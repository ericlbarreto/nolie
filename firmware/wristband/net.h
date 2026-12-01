// Network side of the wristband: Wi-Fi, the WebSocket to the server, the outbox with resend, and
// the audio stream. Runs in its own FreeRTOS task so reading the sensor is never blocked.
#pragma once
#include <stddef.h>
#include <stdint.h>

#include <string>

#include "protocol.h"

namespace nolie {

/// Starts the network task. `boot_id` identifies this boot in event ids.
void netBegin(const char* boot_id);

/// True while the WebSocket to the server is open.
bool netConnected();

/// HTTPS uploads (SERVER_TLS): the board has memory for ONE encrypted connection at a time, so the device socket is
/// closed while a phrase is uploaded (pause=true waits up to 3 s for it to close) and reopened after (pause=false).
/// Events raised meanwhile wait in the outbox and go out when the socket is back.
void netPauseSocket(bool pause);

/// For the screen only: connected, or the socket is closed on purpose for an upload (and reopening, up to 10 s).
/// The rest of the code keeps using netConnected().
bool netLooksOnline();

/// True once per (re)connect of the WebSocket, then false until the next one. The main loop uses it to send a
/// heartbeat at once, so the server learns which wristband this socket belongs to.
bool netTakeJustConnected();

/// Wi-Fi signal in dBm (0 if not connected).
int netWifiRssi();

/// Queues an event for delivery. It is resent until the server acknowledges `id`. Thread-safe.
/// An empty `json` (a builder refused the message) is dropped and logged, never queued.
void netEnqueueEvent(const std::string& id, const std::string& json, bool heartbeat);

/// The next command from the server (a message to show, a ring), if one arrived. Called from the main loop.
/// The network task has already confirmed it with `command_ack`.
bool netPopCommand(ServerCommand* out);

/// Counter that changes whenever the stream is cut: the socket connects or disconnects, or a send fails.
/// The clip task compares it to the value it saw at audio_start and aborts the clip if it changed.
uint32_t netStreamEpoch();

/// Queues a control message of the audio stream (audio_start / audio_end), in order with the audio frames.
/// Returns false if the stream queue is full or `json` is empty (the item was dropped).
bool netEnqueueStreamText(const std::string& json);

/// Queues raw audio bytes (at most 4096 per call), in order with the control messages.
/// Returns false if the stream queue is full (the bytes were dropped).
bool netEnqueueStreamBytes(const uint8_t* data, size_t length);

}  // namespace nolie
