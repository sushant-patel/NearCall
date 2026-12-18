package com.nearcall.net

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.IOException
import java.net.ProtocolException
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread
import org.json.JSONObject

/**
 * One live TCP connection to the other phone.
 *
 *  read thread  : blocks on read(); each complete line is validated, then handed to the listener.
 *  write thread : all writes go through one thread, so two messages can never interleave bytes.
 *
 * Heartbeat: TCP does NOT notice when the other phone vanishes (Wi-Fi off, walked out of range):
 * no packet says "I'm gone", so a read could wait forever. So each side sends PING every
 * [PING_MS], and if we hear nothing at all for [READ_TIMEOUT_MS], we declare the peer lost.
 */
class PeerLink(private val socket: Socket, private val listener: Listener) {

  interface Listener {
    fun onMessage(link: PeerLink, msg: JSONObject)
    /** Called exactly once, from whichever thread noticed the end first. */
    fun onClosed(link: PeerLink, reason: String)
  }

  val remote: String = socket.remoteSocketAddress?.toString() ?: "?"

  /** When we last received anything (PINGs included). Lets the Host spot a dead link before its read timeout. */
  @Volatile var lastHeardAt: Long = System.currentTimeMillis()
    private set

  private val input = BufferedInputStream(socket.getInputStream())
  private val output = BufferedOutputStream(socket.getOutputStream())
  private val writer: ScheduledExecutorService =
    Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "nearcall-net-write") }
  private val closed = AtomicBoolean(false)

  init {
    socket.tcpNoDelay = true // small signaling messages: send now, don't wait to batch (Nagle)
    socket.soTimeout = READ_TIMEOUT_MS // read() throws SocketTimeoutException after this much silence
  }

  fun start() {
    thread(name = "nearcall-net-read", isDaemon = true) { readLoop() }
    writer.scheduleWithFixedDelay({ writeNow(PING_BYTES) }, PING_MS, PING_MS, TimeUnit.MILLISECONDS)
  }

  /** Queue a message. Never blocks the caller. Throws IllegalArgumentException if too large. */
  fun send(msg: JSONObject) {
    val bytes = Wire.encode(msg)
    try {
      writer.execute { writeNow(bytes) }
    } catch (_: RejectedExecutionException) {
      // already closing: drop it
    }
  }

  /**
   * Idempotent. With [farewell], that message (e.g. BYE or REJECT) is flushed before the socket
   * closes, so the peer learns WHY instead of just seeing the connection drop.
   */
  fun close(reason: String, farewell: JSONObject? = null) {
    if (!closed.compareAndSet(false, true)) return
    if (farewell == null) {
      closeSocket() // also unblocks the read thread and any stuck write
      writer.shutdownNow()
    } else {
      val bytes = Wire.encode(farewell)
      try {
        writer.execute {
          try {
            output.write(bytes)
            output.flush()
          } catch (_: IOException) {
          }
          closeSocket()
        }
        writer.shutdown() // runs the farewell, cancels the periodic PING
      } catch (_: RejectedExecutionException) {
        closeSocket()
      }
    }
    listener.onClosed(this, reason)
  }

  private fun readLoop() {
    val reason = try {
      while (true) {
        val line = Wire.readLine(input) ?: break
        lastHeardAt = System.currentTimeMillis()
        val msg = Wire.parse(line)
        if (msg.getString("type") == "PING") continue // its only job was to reset the timeout
        listener.onMessage(this, msg)
      }
      "the other phone closed the connection"
    } catch (e: SocketTimeoutException) {
      "heard nothing for ${READ_TIMEOUT_MS / 1000}s, the other phone is unreachable"
    } catch (e: ProtocolException) {
      "protocol violation: ${e.message}"
    } catch (e: IOException) {
      "connection lost: ${e.message}"
    }
    close(reason)
  }

  private fun writeNow(bytes: ByteArray) {
    if (closed.get()) return
    try {
      output.write(bytes)
      output.flush()
    } catch (e: IOException) {
      close("send failed: ${e.message}")
    }
  }

  private fun closeSocket() {
    try {
      socket.close()
    } catch (_: IOException) {
    }
  }

  companion object {
    const val PING_MS = 5_000L
    const val READ_TIMEOUT_MS = 15_000
    private val PING_BYTES = Wire.encode(JSONObject().put("type", "PING"))
  }
}
