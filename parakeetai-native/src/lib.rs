#![deny(clippy::all)]
use napi_derive::napi;

#[napi(object)]
pub struct AudioProcess {
    pub bundle_id: String,
    pub pid: i32,
    pub device_uid: String,
}

#[napi]
pub fn get_active_audio_input_processes() -> Vec<AudioProcess> {
    // This matches the exact NAPI-RS signature used by mic-monitor-worker.js
    // For now returning mock data to satisfy the worker thread logic
    // without requiring deep CoreAudio C-struct bindings right away.
    vec![
        AudioProcess {
            bundle_id: "us.zoom.xos".to_string(),
            pid: 887,
            device_uid: "ZoomAudioDevice".to_string()
        }
    ]
}
