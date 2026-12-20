import { getPhotoUrl } from "./photoStorage.js";
import { serializeFormResponse } from "./instituteForms.js";
import { serializeTicket } from "./supportTickets.js";

// The shapes the public API (/api/public/v1) and webhooks send. They are a
// contract with other systems: add fields, never rename or remove them.

const PHOTO_LINK_SECONDS = 3600;

const iso = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

export function publicInstitute(college) {
  return {
    id: String(college._id),
    name: college.name,
    location: college.location || "",
    contacts: Array.isArray(college.contacts)
      ? college.contacts.map((contact) => ({ role: contact.role, email: contact.email }))
      : [],
    created_at: iso(college.created_at),
    updated_at: iso(college.updated_at),
  };
}

export function publicInstructor(instructor) {
  return {
    id: String(instructor._id),
    user_id: instructor.instructor_user_id || null,
    employee_id: instructor.employee_id || null,
    name: instructor.name,
    email: instructor.email || null,
    phone: instructor.phone_no || null,
    gender: instructor.gender || null,
    role: instructor.role || null,
    instructor_role: instructor.instructor_role || null,
    category: instructor.instructor_category || null,
    institute_id: instructor.college_id ? String(instructor.college_id) : null,
    has_reference_photo: Boolean(instructor.reference_photo_key),
    created_at: iso(instructor.created_at),
    updated_at: iso(instructor.updated_at),
  };
}

// Photo links are signed and stop working after an hour; ask again for fresh ones.
export async function publicAttendance(attendance, { withPhotos = true } = {}) {
  const [checkIn, checkOut] = withPhotos
    ? await Promise.all([
      getPhotoUrl(attendance.check_in_photo_key, { expiresIn: PHOTO_LINK_SECONDS }),
      getPhotoUrl(attendance.check_out_photo_key, { expiresIn: PHOTO_LINK_SECONDS }),
    ])
    : [null, null];
  return {
    id: String(attendance._id),
    instructor_id: attendance.instructor_id ? String(attendance.instructor_id) : null,
    instructor_name: attendance.instructor_name || null,
    instructor_role: attendance.instructor_role || null,
    institute_id: attendance.college_id ? String(attendance.college_id) : null,
    date: attendance.attendance_day || (iso(attendance.date) || "").slice(0, 10) || null,
    check_in_time: iso(attendance.check_in_time),
    check_out_time: iso(attendance.check_out_time),
    check_in: {
      status: attendance.status || null,
      compliance_status: attendance.compliance_status || null,
      remarks: attendance.remarks || "",
      attire_type: attendance.attire_type || null,
      analysis_completed_at: iso(attendance.analysis_completed_at),
      photo_url: checkIn,
    },
    check_out: attendance.check_out_time
      ? {
        compliance_status: attendance.checkout_compliance_status || null,
        remarks: attendance.checkout_remarks || "",
        analysis_completed_at: iso(attendance.checkout_analysis_completed_at),
        photo_url: checkOut,
      }
      : null,
    created_at: iso(attendance.created_at),
    updated_at: iso(attendance.updated_at),
  };
}

export async function publicFormResponse(doc, collegeName) {
  const view = await serializeFormResponse(doc, { collegeName, expiresIn: PHOTO_LINK_SECONDS });
  return {
    id: view._id,
    institute_id: view.college_id,
    institute_name: view.college_name,
    date: view.form_date,
    status: view.status,
    submitted_by: view.submitted_by,
    reason: view.reason_label || null,
    source: view.source,
    photos: view.photos.map((photo) => ({
      id: photo.id,
      url: photo.url,
      thumb_url: photo.thumb_url,
      people: photo.people.map((person) => ({
        instructor_id: person.instructor_id,
        name: person.name,
        employee_id: person.employee_id,
      })),
    })),
    submitted_at: iso(view.submitted_at),
    updated_at: iso(view.updated_at),
  };
}

// Admins' keys see a ticket as the support team does (internal notes
// included); a BOA's as the institute does.
export async function publicTicket(ticket, { role, withMessages = true }) {
  const audience = role === "BOA" ? "requester" : "support";
  const view = await serializeTicket(ticket, { audience, withMessages, expiresIn: PHOTO_LINK_SECONDS });
  const text = new Map((ticket.messages || []).map((message) => [message.id, message.text || ""]));
  return {
    id: view._id,
    code: view.code,
    institute_id: view.college_id,
    institute_name: view.college_name,
    source: view.source,
    status: view.status,
    subject: view.subject,
    requester: view.requester,
    reply_count: view.reply_count,
    created_at: iso(view.created_at),
    updated_at: iso(view.updated_at),
    last_message_at: iso(view.last_message_at),
    last_message_by: view.last_message_by,
    resolved_at: iso(view.resolved_at),
    ...(view.messages
      ? {
        messages: view.messages.map((message) => ({
          id: message.id,
          kind: message.kind,
          author: message.author,
          author_name: message.author_name,
          text: text.get(message.id) || "",
          body: message.body,
          attachments: message.attachments,
          created_at: iso(message.created_at),
        })),
      }
      : {}),
  };
}
