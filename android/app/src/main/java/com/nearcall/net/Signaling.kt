package com.nearcall.net

import android.util.Log
import java.io.Closeable
import java.io.IOException
import java.net.BindException
import java.net.ConnectException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NoRouteToHostException
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import org.json.JSONObject
import com.nearcall.webrtc.WebRtcEngine

/**
 * The local signaling channel: Host = TCP server, Client = TCP client. One peer at a time.
 *
 * Threading ("thread confinement", same idea as WebRtcEngine): every field below is read and
 * written ONLY on the single "nearcall-signaling" thread. Blocking work (accept, connect, read)
 * runs on its own threads and posts results back here, so there are no locks and no races.
 *
 * Handshake (Kotlin enforces it, so unauthenticated peers never reach JS):
 *   Client -> HELLO {v, roomId, name}
 *   Host   -> WELCOME {v, name}   or   REJECT {reason: BAD_ROOM | BUSY | VERSION | PROTOCOL}
 * After that, PING and BYE are handled here, OFFER / ANSWER / ICE go straight to WebRtcEngine
 * (SDP never needs to visit JS), and every other message (CALL_*, MEDIA, CHAT) is forwarded to JS.
 */
object Signaling {
  const val PROTOCOL_VERSION = 1
  const val DEFAULT_PORT = 8888
  private const val TAG = "NearCall.Signal"
  private const val CONNECT_TIMEOUT_MS = 5_000
  private const val HANDSHAKE_TIMEOUT_MS = 5_000L
  /** A link silent for this long is treated as dead when a new client knocks (PINGs come every 5 s). */
  private const val STALE_LINK_MS = 8_000L

  private val RESERVED_TYPES = setOf("HELLO", "WELCOME", "REJECT", "PING", "BYE")
  private val RTC_TYPES = setOf("OFFER", "ANSWER", "ICE")
  private val ROOM_RE = Regex("^\\d{6}$")
  private val IPV4_RE = Regex("^((25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\.){3}(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)$")

  interface Events {
    /** state: idle | hosting | connecting | connected | disconnected */
    fun onState(state: String, detail: String)
    fun onMessage(json: String)
  }

  data class HostInfo(val ip: String, val port: Int, val roomId: String)

  @Volatile var events: Events? = null

  private val exec = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "nearcall-signaling") }
  private val random = SecureRandom()

  // ---- state: touched only on `exec` ----
  private enum class Role { NONE, HOST, CLIENT }
  private var role = Role.NONE
  private var localName = "Android"
  private var server: ServerSocket? = null
  private var hostInfo: HostInfo? = null
  private var pendingSocket: Socket? = null
  private var pendingConnect: ((Result<String>) -> Unit)? = null
  private var link: PeerLink? = null
  private var linkReady = false // true once the handshake succeeded

  // ======================= public API (any thread) =======================

  fun startHost(name: String, cb: (Result<HostInfo>) -> Unit) = exec.execute { startHostImpl(name, cb) }

  fun connect(ip: String, port: Int, roomId: String, name: String, cb: (Result<String>) -> Unit) =
    exec.execute { connectImpl(ip.trim(), port, roomId.trim(), name, cb) }

  fun send(json: String, cb: (Result<Unit>) -> Unit) = exec.execute { sendImpl(json, cb) }

  /** For native senders (WebRtcEngine): no promise, dropped if not connected. */
  fun sendInternal(msg: JSONObject) = exec.execute {
    val l = link
    if (l == null || !linkReady) return@execute run { Log.w(TAG, "dropping ${msg.optString("type")}: not connected") }
    try {
      l.send(msg)
    } catch (e: IllegalArgumentException) {
      Log.e(TAG, "cannot send ${msg.optString("type")}: ${e.message}")
    }
  }

  /** Stop everything: peer, server, pending connect. */
  fun stop() = exec.execute {
    resetInternal("stopped")
    emitState("idle", "stopped")
  }

  // ======================= host side =======================

  private fun startHostImpl(name: String, cb: (Result<HostInfo>) -> Unit) {
    val existing = hostInfo
    if (role == Role.HOST && existing != null) return cb(Result.success(existing)) // idempotent
    resetInternal("switching to host")

    Log.d(TAG, "interfaces: ${LanAddress.describeAll()}")
    val ip = LanAddress.find()
      ?: return cb(Result.failure(IOException("No Wi-Fi or hotspot address. Join a Wi-Fi network first.")))
    val ss = try {
      bindServer(ip)
    } catch (e: IOException) {
      return cb(Result.failure(e))
    }

    role = Role.HOST
    localName = name
    server = ss
    val info = HostInfo(ip.hostAddress ?: "?", ss.localPort, String.format("%06d", random.nextInt(1_000_000)))
    hostInfo = info
    thread(name = "nearcall-accept", isDaemon = true) { acceptLoop(ss) }
    emitState("hosting", "listening on ${info.ip}:${info.port}")
    cb(Result.success(info))
  }

  private fun bindServer(ip: InetAddress): ServerSocket {
    fun tryBind(port: Int): ServerSocket {
      val ss = ServerSocket()
      ss.reuseAddress = true // lets us re-listen right after a restart (old socket in TIME_WAIT)
      try {
        ss.bind(InetSocketAddress(ip, port), 1) // bind to the Wi-Fi IP only, not 0.0.0.0
      } catch (e: IOException) {
        closeQuietly(ss)
        throw e
      }
      return ss
    }
    return try {
      tryBind(DEFAULT_PORT)
    } catch (e: BindException) {
      Log.w(TAG, "port $DEFAULT_PORT busy (${e.message}), letting the OS pick one")
      tryBind(0)
    }
  }

  /** Runs on "nearcall-accept". accept() blocks until a client connects or the server closes. */
  private fun acceptLoop(ss: ServerSocket) {
    while (true) {
      val s = try {
        ss.accept()
      } catch (e: IOException) {
        Log.d(TAG, "accept loop ended: ${e.message}")
        return
      }
      exec.execute { onIncoming(ss, s) }
    }
  }

  private fun onIncoming(ss: ServerSocket, s: Socket) {
    if (server !== ss) return closeQuietly(s) // stale: that server was already stopped
    Log.i(TAG, "incoming connection from ${s.remoteSocketAddress}")
    val current = link
    if (current != null) {
      val silentMs = System.currentTimeMillis() - current.lastHeardAt
      if (silentMs < STALE_LINK_MS) {
        // One phone at a time: tell the newcomer why, then hang up on it.
        PeerLink(s, IGNORE).close("busy", reject("BUSY"))
        return
      }
      // The current Client went silent (e.g. its Wi-Fi dropped, so it never said goodbye) and is
      // probably the one knocking again. Drop the dead link so it can rejoin and resume the call.
      link = null
      linkReady = false
      current.close("no data for ${silentMs / 1000} s")
      emitState("hosting", "the other phone went silent")
    }
    attach(PeerLink(s, linkListener))
  }

  // ======================= client side =======================

  private fun connectImpl(ip: String, port: Int, roomId: String, name: String, cb: (Result<String>) -> Unit) {
    // Validate before touching the network. IPv4 literal only: never trigger a DNS lookup.
    if (!IPV4_RE.matches(ip)) return cb(fail("Enter an IPv4 address like 192.168.1.35"))
    if (port !in 1..65535) return cb(fail("Port must be 1 to 65535"))
    if (!ROOM_RE.matches(roomId)) return cb(fail("Room code must be 6 digits"))

    resetInternal("starting a new connection")
    role = Role.CLIENT
    localName = name
    pendingConnect = cb
    val s = Socket()
    pendingSocket = s
    emitState("connecting", "$ip:$port")

    thread(name = "nearcall-connect", isDaemon = true) {
      try {
        s.connect(InetSocketAddress(InetAddress.getByName(ip), port), CONNECT_TIMEOUT_MS)
        exec.execute { onConnected(s, roomId) }
      } catch (e: IOException) {
        Log.w(TAG, "connect failed: $e")
        exec.execute { if (pendingSocket === s) failConnect(describeConnectError(e)) }
      }
    }
  }

  private fun onConnected(s: Socket, roomId: String) {
    if (pendingSocket !== s) return closeQuietly(s) // cancelled while connecting
    pendingSocket = null
    val l = PeerLink(s, linkListener)
    attach(l)
    l.send(
      JSONObject().put("type", "HELLO").put("v", PROTOCOL_VERSION).put("roomId", roomId).put("name", localName),
    )
  }

  private fun failConnect(reason: String) {
    pendingSocket?.let(::closeQuietly)
    pendingSocket = null
    link?.let {
      link = null
      it.close(reason)
    }
    linkReady = false
    role = Role.NONE
    val cb = pendingConnect
    pendingConnect = null
    emitState("idle", reason)
    cb?.invoke(fail(reason))
  }

  private fun describeConnectError(e: IOException): String = when (e) {
    is SocketTimeoutException ->
      "Timed out. Are both phones on the same Wi-Fi, and is local network access allowed?"
    is ConnectException -> "Nothing is listening there. Is the Host started, and is the port right?"
    is NoRouteToHostException -> "No route to that address. Check the IP and the Wi-Fi."
    else -> "Could not connect: ${e.message}"
  }

  // ======================= shared: link lifecycle =======================

  private fun attach(l: PeerLink) {
    link = l
    linkReady = false
    l.start()
    exec.schedule(
      { if (link === l && !linkReady) l.close("handshake timed out") },
      HANDSHAKE_TIMEOUT_MS,
      TimeUnit.MILLISECONDS,
    )
  }

  private val linkListener = object : PeerLink.Listener {
    override fun onMessage(link: PeerLink, msg: JSONObject) = exec.execute { onLinkMessage(link, msg) }
    override fun onClosed(link: PeerLink, reason: String) = exec.execute { onLinkClosed(link, reason) }
  }

  private fun onLinkMessage(l: PeerLink, msg: JSONObject) {
    if (l !== link) return // a message from a connection we already dropped
    val type = msg.getString("type")
    if (!linkReady) return handshake(l, type, msg)
    when (type) {
      "BYE" -> l.close("the other phone hung up")
      in RESERVED_TYPES -> l.close("protocol violation: unexpected $type")
      in RTC_TYPES -> WebRtcEngine.onSignal(msg)
      else -> events?.onMessage(msg.toString())
    }
  }

  private fun handshake(l: PeerLink, type: String, msg: JSONObject) {
    when (role) {
      Role.HOST -> {
        val info = hostInfo ?: return l.close("not hosting")
        val v = msg.optInt("v", -1)
        when {
          type != "HELLO" -> l.close("expected HELLO, got $type", reject("PROTOCOL"))
          v != PROTOCOL_VERSION -> l.close("client speaks protocol v$v", reject("VERSION"))
          !sameSecret(msg.optString("roomId"), info.roomId) -> l.close("wrong room code", reject("BAD_ROOM"))
          else -> {
            linkReady = true
            l.send(JSONObject().put("type", "WELCOME").put("v", PROTOCOL_VERSION).put("name", localName))
            emitState("connected", cleanName(msg.optString("name")))
          }
        }
      }
      Role.CLIENT -> when (type) {
        "WELCOME" -> {
          linkReady = true
          val peer = cleanName(msg.optString("name"))
          emitState("connected", peer)
          pendingConnect?.invoke(Result.success(peer))
          pendingConnect = null
        }
        "REJECT" -> l.close(describeReject(msg.optString("reason")))
        else -> l.close("expected WELCOME, got $type")
      }
      Role.NONE -> l.close("not active")
    }
  }

  private fun onLinkClosed(l: PeerLink, reason: String) {
    if (l !== link) return
    Log.i(TAG, "link to ${l.remote} closed: $reason")
    link = null
    linkReady = false
    when (role) {
      Role.HOST -> emitState("hosting", reason) // keep listening for the next client
      Role.CLIENT -> if (pendingConnect != null) failConnect(reason) else {
        role = Role.NONE
        emitState("disconnected", reason)
      }
      Role.NONE -> Unit
    }
  }

  // ======================= send / reset =======================

  private fun sendImpl(json: String, cb: (Result<Unit>) -> Unit) {
    val l = link
    if (l == null || !linkReady) return cb(fail("Not connected"))
    val msg = try {
      Wire.parse(json) // our own JS is validated too: same rules both directions
    } catch (e: IOException) {
      return cb(Result.failure(e))
    }
    val t = msg.getString("type")
    if (t in RESERVED_TYPES || t in RTC_TYPES) return cb(fail("\"${msg.getString("type")}\" is reserved"))
    try {
      l.send(msg)
    } catch (e: IllegalArgumentException) {
      return cb(Result.failure(e))
    }
    cb(Result.success(Unit))
  }

  private fun resetInternal(reason: String) {
    link?.let {
      link = null
      it.close(reason, JSONObject().put("type", "BYE"))
    }
    linkReady = false
    server?.let(::closeQuietly) // makes accept() throw, ending the accept thread
    server = null
    hostInfo = null
    pendingSocket?.let(::closeQuietly) // aborts an in-progress connect()
    pendingSocket = null
    pendingConnect?.invoke(fail(reason))
    pendingConnect = null
    role = Role.NONE
  }

  // ======================= helpers =======================

  private fun emitState(state: String, detail: String) {
    Log.i(TAG, "state=$state ($detail)")
    events?.onState(state, detail)
  }

  private fun reject(code: String) = JSONObject().put("type", "REJECT").put("reason", code)

  private fun describeReject(code: String) = when (code) {
    "BAD_ROOM" -> "Wrong room code"
    "BUSY" -> "The host is already connected to another phone"
    "VERSION" -> "The two phones run different NearCall versions"
    else -> "The host refused the connection ($code)"
  }

  /** Constant-time compare: response timing does not reveal how many digits were right. */
  private fun sameSecret(a: String, b: String) =
    MessageDigest.isEqual(a.toByteArray(Charsets.UTF_8), b.toByteArray(Charsets.UTF_8))

  private fun cleanName(raw: String) = raw.filter { !it.isISOControl() }.take(40).ifBlank { "Unknown phone" }

  private fun <T> fail(msg: String): Result<T> = Result.failure(IOException(msg))

  private fun closeQuietly(c: Closeable) {
    try {
      c.close()
    } catch (_: IOException) {
    }
  }

  private val IGNORE = object : PeerLink.Listener {
    override fun onMessage(link: PeerLink, msg: JSONObject) = Unit
    override fun onClosed(link: PeerLink, reason: String) = Unit
  }
}
