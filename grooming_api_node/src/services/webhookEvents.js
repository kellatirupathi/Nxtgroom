import { idMatch } from "../middleware/auth.js";
import { publicAttendance, publicFormResponse, publicInstitute, publicInstructor } from "./publicResources.js";
import { emitWebhookEvent, hasSubscribers } from "./webhooks.js";

// Webhook events for institutes, instructors, attendance and form responses.
// Each loads the record as it is now and sends it in the public shape. They
// never throw, so a caller can fire them after its change without waiting.

// Runs `work` only when some webhook listens for `type`.
function quietly(db, type, work) {
  return Promise.resolve().then(async () => {
    if (await hasSubscribers(db, type)) await work();
  }).catch((error) => {
    console.error(`Webhook event could not be prepared (${error?.code || error?.name || "ERROR"})`);
  });
}

export function instituteEvent(db, type, collegeId) {
  return quietly(db, type, async () => {
    const college = await db.collection("colleges").findOne({ _id: idMatch(String(collegeId)) });
    if (!college) return;
    const data = { ...publicInstitute(college), ...(type.endsWith(".deleted") ? { deleted_at: college.deleted_at || new Date() } : {}) };
    await emitWebhookEvent(db, type, { collegeId: String(college._id), data });
  });
}

export function instructorEvent(db, type, instructorId) {
  return quietly(db, type, async () => {
    const instructor = await db.collection("instructors").findOne({ _id: idMatch(String(instructorId)) });
    if (!instructor) return;
    const data = { ...publicInstructor(instructor), ...(type.endsWith(".deleted") ? { deleted_at: instructor.deleted_at || new Date() } : {}) };
    await emitWebhookEvent(db, type, { collegeId: instructor.college_id ? String(instructor.college_id) : null, data });
  });
}

// `attendance` is the record or its id. A deleted record is passed as it was.
// `extra` is added to the data (such as which photo was evaluated).
export function attendanceEvent(db, type, attendance, extra = {}) {
  return quietly(db, type, async () => {
    const record = typeof attendance === "object" && attendance
      ? (type === "attendance.deleted" ? attendance : await db.collection("attendance").findOne({ _id: attendance._id }))
      : await db.collection("attendance").findOne({ _id: idMatch(String(attendance)) });
    if (!record) return;
    const deleted = type === "attendance.deleted";
    const data = { ...await publicAttendance(record, { withPhotos: !deleted }), ...extra, ...(deleted ? { deleted_at: new Date() } : {}) };
    await emitWebhookEvent(db, type, { collegeId: record.college_id ? String(record.college_id) : null, data });
  });
}

export function formResponseEvent(db, doc, collegeName) {
  return quietly(db, "form_response.submitted", async () => {
    await emitWebhookEvent(db, "form_response.submitted", {
      collegeId: String(doc.college_id),
      data: () => publicFormResponse(doc, collegeName),
    });
  });
}
