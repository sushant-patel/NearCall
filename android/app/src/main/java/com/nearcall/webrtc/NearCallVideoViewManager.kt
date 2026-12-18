package com.nearcall.webrtc

import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewManagerDelegate
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.viewmanagers.NearCallVideoViewManagerDelegate
import com.facebook.react.viewmanagers.NearCallVideoViewManagerInterface

/**
 * Factory + prop-setter for <NearCallVideoView/>. Fabric calls createViewInstance when the component
 * mounts, the generated delegate routes JS props to the setters, and onDropViewInstance on unmount.
 */
@ReactModule(name = NearCallVideoViewManager.NAME)
class NearCallVideoViewManager :
  SimpleViewManager<NearCallVideoView>(),
  NearCallVideoViewManagerInterface<NearCallVideoView> {

  private val delegate = NearCallVideoViewManagerDelegate(this)

  override fun getDelegate(): ViewManagerDelegate<NearCallVideoView> = delegate

  override fun getName(): String = NAME

  override fun createViewInstance(context: ThemedReactContext): NearCallVideoView = NearCallVideoView(context)

  @ReactProp(name = "streamRole")
  override fun setStreamRole(view: NearCallVideoView, value: String?) = view.setStreamRole(value)

  @ReactProp(name = "mirror")
  override fun setMirror(view: NearCallVideoView, value: Boolean) = view.setMirror(value)

  override fun onDropViewInstance(view: NearCallVideoView) {
    view.dispose()
    super.onDropViewInstance(view)
  }

  companion object {
    const val NAME = "NearCallVideoView"
  }
}
