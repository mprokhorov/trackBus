-keepattributes JavascriptInterface
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class by.mprokhorov.trackbus.NativeAndroidBridge { *; }
