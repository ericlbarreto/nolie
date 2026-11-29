import mongoose from "mongoose";
import type { Model, Schema as MongooseSchema } from "mongoose";
import { WHATSAPP_INBOUND_TTL_S } from "../repository.js";

// mongoose is a CommonJS package: under Node's ESM loader only the default import is reliable,
// so every value is taken from it (a named import such as `models` fails at runtime, while the tests still pass).
const { model, models, Schema } = mongoose;

// Business ids are used as `_id` (strings) so lookups are direct and upserts are simple.
// Nested objects that the app owns are stored as Mixed: the TypeScript types in ../types.ts are the schema.
const options = { versionKey: false, minimize: false } as const;

/** `Person.demo` (evaluator mode). A typed sub-schema, so the dates are cast like everywhere else. */
const demoSchema = new Schema(
  { access_hashes: [String], owner_phone_key: String, created_at: Date, last_used_at: Date, active: Boolean, deactivated_at: Date },
  { _id: false, versionKey: false },
);

const personSchema = new Schema(
  { _id: String, display_name: String, age: Number, phone: String, address: String, rooms: [String], demo: { type: demoSchema, default: undefined } },
  options,
);
// One ACTIVE demo person per owner phone; an evaluator who left can sign up again with the same number.
personSchema.index({ "demo.owner_phone_key": 1 }, { unique: true, partialFilterExpression: { "demo.active": true } });
// An access hash opens one person only. `$type: "string"` leaves out people without hashes (and empty lists).
personSchema.index({ "demo.access_hashes": 1 }, { unique: true, partialFilterExpression: { "demo.access_hashes": { $type: "string" } } });

const caregiverSchema = new Schema({ _id: String, name: String, phone: String }, options);

const membershipSchema = new Schema(
  {
    _id: String,
    person_id: { type: String, index: true },
    caregiver_id: String,
    label: String,
    kind: String,
    role: String,
    channels: [String],
    accepts_ai_calls: Boolean,
    created_at: Date,
    consented_at: Date,
    consented_by: String,
  },
  options,
);

const deviceSchema = new Schema(
  {
    _id: String,
    person_id: String,
    token_hash: String,
    last_seen_at: Date,
    battery: Number,
    wifi_rssi: Number,
    firmware: String,
    boot_id: String,
  },
  options,
);

const policySchema = new Schema(
  {
    _id: String,
    triage_wait_s: Number,
    failure_retry_s: Number,
    samu_guidance_after_s: Number,
    steps: [Schema.Types.Mixed],
  },
  options,
);

const deviceEventSchema = new Schema(
  { device_id: String, event_id: String, type: String, received_at: Date, payload: Schema.Types.Mixed },
  options,
);
deviceEventSchema.index({ device_id: 1, event_id: 1 }, { unique: true });

const incidentSchema = new Schema(
  {
    _id: String,
    key: { type: String, required: true, unique: true },
    person_id: { type: String, index: true },
    device_id: { type: String, index: true },
    type: String,
    status: String,
    version: { type: Number, required: true },
    opened_at: Date,
    updated_at: Date,
    closed_at: Date,
    resolution: String,
    resolved_by: String,
    note: String,
    sensor_trace: Schema.Types.Mixed,
    clip: Schema.Types.Mixed,
    triage: Schema.Types.Mixed,
    location: Schema.Types.Mixed,
    repeats: [Schema.Types.Mixed],
    timeline: [Schema.Types.Mixed],
    escalation: Schema.Types.Mixed,
  },
  options,
);
incidentSchema.index({ status: 1, "escalation.next_due_at": 1 });

/** When each phone (by `phoneKey`) last wrote to our WhatsApp number. */
// Old records (strangers included) expire after 48 h: the 24 h window needs no more.
const whatsappInboundSchema = new Schema({ _id: String, last_at: { type: Date, expires: WHATSAPP_INBOUND_TTL_S } }, options);

// `models.X ?? model(...)` keeps this safe when the module is imported twice (watch mode, tests).
function define(name: string, schema: MongooseSchema): Model<any> {
  return (models[name] ?? model(name, schema)) as unknown as Model<any>;
}

export const PersonModel = define("Person", personSchema);
export const CaregiverModel = define("Caregiver", caregiverSchema);
export const MembershipModel = define("Membership", membershipSchema);
export const DeviceModel = define("Device", deviceSchema);
export const PolicyModel = define("EscalationPolicy", policySchema);
export const DeviceEventModel = define("DeviceEvent", deviceEventSchema);
export const IncidentModel = define("Incident", incidentSchema);
export const WhatsAppInboundModel = define("WhatsAppInbound", whatsappInboundSchema);
