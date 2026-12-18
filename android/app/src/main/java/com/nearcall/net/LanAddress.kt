package com.nearcall.net

import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.SocketException

/**
 * Finds this phone's private IPv4 address on Wi-Fi (or its own hotspot).
 *
 * A phone has several network interfaces at once: wlan0 (Wi-Fi), rmnet* (mobile data),
 * tun* (VPN), lo (loopback). We listen ONLY on the Wi-Fi / hotspot address, so the signaling
 * server is never exposed on mobile data or a VPN.
 */
object LanAddress {
  private val ALLOWED_PREFIXES = listOf("wlan", "swlan", "ap", "softap", "eth")

  fun find(): Inet4Address? = try {
    allInterfaces()
      .filter { it.isUp && !it.isLoopback && ALLOWED_PREFIXES.any { p -> it.name.startsWith(p) } }
      .sortedBy { if (it.name.startsWith("wlan")) 0 else 1 } // prefer real Wi-Fi over hotspot
      .flatMap { it.inetAddresses.toList() }
      .filterIsInstance<Inet4Address>()
      .firstOrNull { it.isSiteLocalAddress } // 10.x, 172.16-31.x, 192.168.x
  } catch (e: SocketException) {
    null
  }

  /** For logs: every interface and its addresses, e.g. "wlan0[up]=/192.168.1.35". */
  fun describeAll(): String = try {
    allInterfaces().joinToString("; ") { nif ->
      val addrs = nif.inetAddresses.toList().joinToString(",")
      "${nif.name}[${if (nif.isUp) "up" else "down"}]=$addrs"
    }
  } catch (e: SocketException) {
    "unavailable: ${e.message}"
  }

  private fun allInterfaces(): List<NetworkInterface> =
    NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
}
