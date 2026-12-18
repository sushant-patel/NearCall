package com.nearcall.webrtc

import android.content.Context
import android.graphics.SurfaceTexture
import android.view.TextureView
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.webrtc.EglBase
import org.webrtc.EglRenderer
import org.webrtc.GlRectDrawer
import org.webrtc.VideoFrame
import org.webrtc.VideoSink

/**
 * The Android View that React Native places on screen for <NearCallVideoView/>.
 *
 * Why a TextureView (and not WebRTC's SurfaceViewRenderer)?
 *   A SurfaceView is drawn in its own window layer, so it ignores rounded corners, cannot be moved smoothly,
 *   and two of them fight over which one is on top. A TextureView is an ordinary view: it is clipped by its
 *   parent (rounded self-view), follows drag animations, and stacks in normal layout order.
 *
 * How frames get drawn: WebRtcEngine pushes VideoFrames into this view (it is a VideoSink) → EglRenderer
 * draws each frame with OpenGL on its own thread into this TextureView's SurfaceTexture. JS never sees frames.
 */
class NearCallVideoView(context: Context) : TextureView(context), TextureView.SurfaceTextureListener, VideoSink {

  private val renderer = EglRenderer("NearCallVideoView")
  private var streamRole: String? = null
  private var released = false

  init {
    renderer.init(WebRtcEngine.eglBase.eglBaseContext, EglBase.CONFIG_PLAIN, GlRectDrawer())
    surfaceTextureListener = this
  }

  fun setStreamRole(role: String?) {
    if (role == streamRole || released) return
    WebRtcEngine.detachSink(this)
    streamRole = role
    when (role) {
      "local" -> WebRtcEngine.attachLocalSink(this)
      "remote" -> WebRtcEngine.attachRemoteSink(this) // frames start once the other phone's track arrives
    }
  }

  fun setMirror(mirror: Boolean) = renderer.setMirror(mirror)

  /** Called by WebRTC for every captured (local) or decoded (remote) frame. */
  override fun onFrame(frame: VideoFrame) = renderer.onFrame(frame)

  // ---- the GPU surface comes and goes with the view ----

  override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
    fillView(width, height)
    renderer.createEglSurface(surface)
  }

  override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) = fillView(width, height)

  override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
    // Wait (briefly) until the render thread has stopped using the surface, then let Android free it.
    val done = CountDownLatch(1)
    renderer.releaseEglSurface { done.countDown() }
    done.await(1, TimeUnit.SECONDS)
    return true
  }

  override fun onSurfaceTextureUpdated(surface: SurfaceTexture) = Unit

  /** "Aspect fill": crop each frame to the view's shape, so video fills the view with no black bars. */
  private fun fillView(width: Int, height: Int) {
    if (width > 0 && height > 0) renderer.setLayoutAspectRatio(width.toFloat() / height)
  }

  /** Called when React Native drops this view: stop receiving frames, then free the GL resources. */
  fun dispose() {
    if (released) return
    released = true
    WebRtcEngine.detachSink(this)
    renderer.release()
  }
}
