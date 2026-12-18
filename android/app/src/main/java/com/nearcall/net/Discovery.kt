package com.nearcall.net

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import java.net.Inet4Address

/**
 * Android NSD (Network Service Discovery = mDNS / DNS-SD on the LAN, no server needed).
 *
 *   Host:   "I offer _nearcall._tcp on port 8888"   ──multicast──►  every phone on the Wi-Fi
 *   Client: "who offers _nearcall._tcp?"  ─► found "NearCall Pixel 10" ─► resolve ─► 192.168.1.35:8888
 *
 * The room code is deliberately NOT advertised: anyone on the network can read mDNS. Discovery tells
 * you WHERE the Host is; the code (read off the Host's screen) proves you are allowed in.
 *
 * Threading: all state is confined to the main thread; NSD callbacks are posted there.
 * Pre-API-34 NSD can resolve only one service at a time, so resolves are queued.
 */
object Discovery {
  private const val TAG = "NearCall.NSD"
  private const val SERVICE_TYPE = "_nearcall._tcp."

  interface Events {
    fun onFound(name: String, ip: String, port: Int)
    fun onLost(name: String)
    fun onError(message: String)
  }

  @Volatile var events: Events? = null

  private val main = Handler(Looper.getMainLooper())
  private var nsd: NsdManager? = null
  private var registration: NsdManager.RegistrationListener? = null
  private var discovery: NsdManager.DiscoveryListener? = null
  private val resolveQueue = ArrayDeque<NsdServiceInfo>()
  private var resolving = false

  /** Handler.post returns Boolean; our public API returns Unit. */
  private fun onMain(block: () -> Unit) {
    main.post(block)
  }

  private fun manager(ctx: Context): NsdManager =
    nsd ?: (ctx.applicationContext.getSystemService(Context.NSD_SERVICE) as NsdManager).also { nsd = it }

  // ======================= Host: advertise =======================

  fun advertise(ctx: Context, port: Int, deviceName: String) = onMain {
    stopAdvertisingImpl()
    val info = NsdServiceInfo().apply {
      serviceName = "NearCall ${deviceName.take(40)}"
      serviceType = SERVICE_TYPE
      setPort(port)
    }
    val listener = object : NsdManager.RegistrationListener {
      override fun onServiceRegistered(info: NsdServiceInfo) {
        Log.i(TAG, "advertising as '${info.serviceName}' on port $port")
      }

      override fun onRegistrationFailed(info: NsdServiceInfo, errorCode: Int) {
        Log.w(TAG, "advertise failed: $errorCode")
        main.post { if (registration === this) registration = null }
        events?.onError("Could not advertise on the network (code $errorCode). Joining by IP still works.")
      }

      override fun onServiceUnregistered(info: NsdServiceInfo) = Unit
      override fun onUnregistrationFailed(info: NsdServiceInfo, errorCode: Int) = Unit
    }
    registration = listener
    manager(ctx).registerService(info, NsdManager.PROTOCOL_DNS_SD, listener)
  }

  fun stopAdvertising() = onMain { stopAdvertisingImpl() }

  private fun stopAdvertisingImpl() {
    val l = registration ?: return
    registration = null
    try {
      nsd?.unregisterService(l)
    } catch (e: IllegalArgumentException) {
      // listener was never fully registered (e.g. registration failed): nothing to undo
    }
  }

  // ======================= Client: discover + resolve =======================

  fun startDiscovery(ctx: Context) = onMain {
    if (discovery != null) return@onMain
    val listener = object : NsdManager.DiscoveryListener {
      override fun onDiscoveryStarted(type: String) {
        Log.i(TAG, "discovery started")
      }

      override fun onDiscoveryStopped(type: String) {
        Log.i(TAG, "discovery stopped")
      }

      override fun onServiceFound(info: NsdServiceInfo) {
        main.post {
          if (discovery !== this) return@post
          resolveQueue.addLast(info)
          resolveNext()
        }
      }

      override fun onServiceLost(info: NsdServiceInfo) {
        main.post { if (discovery === this) events?.onLost(info.serviceName) }
      }

      override fun onStartDiscoveryFailed(type: String, errorCode: Int) {
        Log.w(TAG, "discovery failed to start: $errorCode")
        main.post { if (discovery === this) discovery = null }
        events?.onError("Network discovery failed (code $errorCode). Enter the Host's IP instead.")
      }

      override fun onStopDiscoveryFailed(type: String, errorCode: Int) = Unit
    }
    discovery = listener
    manager(ctx).discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
  }

  fun stopDiscovery() = onMain {
    val l = discovery ?: return@onMain
    discovery = null
    resolveQueue.clear()
    try {
      nsd?.stopServiceDiscovery(l)
    } catch (e: IllegalArgumentException) {
    }
  }

  private fun resolveNext() {
    if (resolving || discovery == null) return
    val next = resolveQueue.removeFirstOrNull() ?: return
    resolving = true
    @Suppress("DEPRECATION") // the API 34 replacement (ServiceInfoCallback) does not exist on our minSdk 24
    nsd?.resolveService(next, object : NsdManager.ResolveListener {
      override fun onServiceResolved(info: NsdServiceInfo) {
        main.post {
          resolving = false
          val ip = ipv4Of(info)
          val port = info.port
          if (discovery != null && ip != null && port in 1..65535) {
            Log.i(TAG, "resolved '${info.serviceName}' -> $ip:$port")
            events?.onFound(info.serviceName.take(63), ip, port)
          }
          resolveNext()
        }
      }

      override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) {
        main.post {
          resolving = false
          Log.w(TAG, "resolve '${info.serviceName}' failed: $errorCode")
          resolveNext()
        }
      }
    })
  }

  private fun ipv4Of(info: NsdServiceInfo): String? {
    val addresses = if (Build.VERSION.SDK_INT >= 34) {
      info.hostAddresses
    } else {
      @Suppress("DEPRECATION")
      listOfNotNull(info.host)
    }
    return addresses.filterIsInstance<Inet4Address>().firstOrNull()?.hostAddress
  }
}
