package com.kjsugi77.keishi.ai

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.kjsugi77.keishi.ai.ui.ConnectionState
import com.kjsugi77.keishi.ai.ui.KeishiArenaScreen

class MainActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val controller = (application as KeishiAiApplication).arenaController

        setContent {
            val ui by controller.state.collectAsState()
            val keepAwake = ui.connectionState != ConnectionState.DISCONNECTED

            // 接続・待機・対局中は端末スリープによる通信遮断を防止
            DisposableEffect(keepAwake) {
                if (keepAwake) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
                onDispose {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
            }

            MaterialTheme {
                KeishiArenaScreen(controller = controller)
            }
        }
    }
}
