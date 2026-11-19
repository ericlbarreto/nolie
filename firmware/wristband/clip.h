// Records the 30 seconds that follow an impact and streams them to the server while recording.
#pragma once
#include <string>

namespace nolie {

/// Starts the clip task. Call once, after M5.begin().
void clipBegin(const char* boot_id);

/// Starts recording for the fall whose `fall_detected` event id is `incident_ref`.
/// Ignored if a clip is already being recorded, or if there is no connection to stream to.
void clipStart(const std::string& incident_ref);

/// True while the microphone is recording a clip.
bool clipRecording();

}  // namespace nolie
