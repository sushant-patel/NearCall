package com.nearcall.net

import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.InputStream
import java.net.ProtocolException
import org.json.JSONException
import org.json.JSONObject

/**
 * The wire format ("framing") for NearCall signaling.
 *
 * TCP gives us a byte STREAM, not messages: two writes can arrive glued together or split
 * apart. So we mark message boundaries ourselves: one JSON object per line, ended by '\n'.
 *
 * Everything read from the socket is untrusted input, so we:
 *  - cap the line length (a peer cannot make us buffer an endless line),
 *  - require a JSON *object* with a well-formed "type" field.
 * Per-message field checks happen where each message is handled.
 */
object Wire {
  /** Generous for SDP (typically 3 to 8 KB) while still bounding memory. */
  const val MAX_LINE_BYTES = 64 * 1024

  private val TYPE_RE = Regex("^[A-Z][A-Z_]{1,31}$")

  /**
   * Reads one '\n'-terminated line. Returns null on a clean end of stream (peer closed).
   * Pass a buffered stream: this reads byte by byte.
   */
  fun readLine(input: InputStream): String? {
    val buf = ByteArrayOutputStream(256)
    while (true) {
      val b = input.read()
      if (b == -1) {
        if (buf.size() == 0) return null
        throw EOFException("stream ended in the middle of a message")
      }
      if (b == '\n'.code) break
      if (buf.size() >= MAX_LINE_BYTES) throw ProtocolException("message larger than $MAX_LINE_BYTES bytes")
      buf.write(b)
    }
    return String(buf.toByteArray(), Charsets.UTF_8)
  }

  /** Parses and minimally validates one line. Throws ProtocolException on anything malformed. */
  fun parse(line: String): JSONObject {
    val obj = try {
      JSONObject(line)
    } catch (e: JSONException) {
      throw ProtocolException("not a JSON object")
    }
    val type = obj.optString("type", "")
    if (!TYPE_RE.matches(type)) throw ProtocolException("missing or invalid \"type\"")
    return obj
  }

  /** JSONObject.toString() escapes newlines inside strings, so the output is always one line. */
  fun encode(msg: JSONObject): ByteArray {
    val bytes = (msg.toString() + "\n").toByteArray(Charsets.UTF_8)
    require(bytes.size <= MAX_LINE_BYTES) { "message larger than $MAX_LINE_BYTES bytes" }
    return bytes
  }
}
