import { db } from "./firebase";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
} from "firebase/firestore";

const BOOKINGS_COLLECTION = "bookings";

/**
 * Build a deterministic booking document ID from court/date/hour.
 *
 * This composite ID is the core double-booking safeguard in this module:
 * the same court on the same date at the same hour always resolves to the
 * same Firestore document, so a second booking attempt naturally collides
 * with the first instead of creating a duplicate reservation.
 *
 * @param {string} courtId
 * @param {string} date
 * @param {number} hour
 * @returns {string}
 */
function buildBookingId(courtId, date, hour) {
  return `${courtId}_${date}_${hour}`;
}

/**
 * Create a confirmed booking if the slot is still available.
 *
 * @param {string} courtId
 * @param {string} date
 * @param {number} hour
 * @param {string} userId
 * @param {object} [extra={}]
 * @returns {Promise<void>}
 */
export async function bookSlot(courtId, date, hour, userId, extra = {}) {
  const bookingId = buildBookingId(courtId, date, hour);
  const bookingRef = doc(db, BOOKINGS_COLLECTION, bookingId);
  const existingBooking = await getDoc(bookingRef);

  if (existingBooking.exists() && existingBooking.data().status === "confirmed") {
    throw new Error("This slot is already booked...");
  }

  await setDoc(bookingRef, {
    courtId,
    date,
    hour,
    userId,
    status: "confirmed",
    type: extra.type || "open_play",
    coachId: extra.coachId ?? null,
    createdAt: serverTimestamp(),
  }, { merge: true });
}

/**
 * Create a confirmed booking atomically to prevent race conditions.
 *
 * @param {string} courtId
 * @param {string} date
 * @param {number} hour
 * @param {string} userId
 * @param {object} [extra={}]
 * @returns {Promise<void>}
 */
export async function bookSlotStrict(courtId, date, hour, userId, extra = {}) {
  const bookingId = buildBookingId(courtId, date, hour);
  const bookingRef = doc(db, BOOKINGS_COLLECTION, bookingId);

  await runTransaction(db, async (transaction) => {
    const existingBooking = await transaction.get(bookingRef);

    if (existingBooking.exists() && existingBooking.data().status === "confirmed") {
      throw new Error("This slot is already booked...");
    }

    transaction.set(
      bookingRef,
      {
        courtId,
        date,
        hour,
        userId,
        status: "confirmed",
        type: extra.type || "open_play",
        coachId: extra.coachId ?? null,
        createdAt: serverTimestamp(),
      },
      { merge: true }
    );
  });
}

/**
 * Fetch all confirmed booking hours for a given court and date.
 *
 * @param {string} courtId
 * @param {string} date
 * @returns {Promise<number[]>}
 */
export async function getBookedHours(courtId, date) {
  const bookingsRef = collection(db, BOOKINGS_COLLECTION);
  const q = query(
    bookingsRef,
    where("courtId", "==", courtId),
    where("date", "==", date),
    where("status", "==", "confirmed")
  );

  const snapshot = await getDocs(q);
  return snapshot.docs.map((docSnap) => docSnap.data().hour).sort((a, b) => a - b);
}

/**
 * Soft-delete a booking by marking it as cancelled.
 *
 * @param {string} courtId
 * @param {string} date
 * @param {number} hour
 * @returns {Promise<void>}
 */
export async function cancelBooking(courtId, date, hour) {
  const bookingId = buildBookingId(courtId, date, hour);
  const bookingRef = doc(db, BOOKINGS_COLLECTION, bookingId);

  await setDoc(bookingRef, { status: "cancelled" }, { merge: true });
}
