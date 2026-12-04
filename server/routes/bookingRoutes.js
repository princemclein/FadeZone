const express = require("express");
const router = express.Router();
const db = require("../config/db");
const uploadReceipt = require("../middleware/uploadReceipt");
const fs = require("fs");
const crypto = require("crypto");
const path = require("path");
const requireAdmin = require("../middleware/requireAdmin");
const { rateLimit } = require("express-rate-limit");
const resolveReceiptFilePath = require("../utils/receiptPath");
const normalizePhilippineMobileNumber = require("../utils/philippineMobile");
const {
  generateTrackingToken,
  hashTrackingToken,
} = require("../utils/bookingTrackingToken");

const HAIRCUT_PRICE = 150;
const DOWNPAYMENT_AMOUNT = 60;
const REMAINING_BALANCE = 90;
const RESERVATION_MINUTES = 90;
const RECEIPT_DIRECTORY = path.resolve(
  __dirname,
  "..",
  "uploads",
  "receipts",
);

// Limit public booking submissions
const bookingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many booking attempts. Please try again in 15 minutes.",
  },
});

const trackingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many tracking requests. Please try again later.",
  },
});

const createError = (message, statusCode) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

// GET booking API status
router.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Booking API is running!",
  });
});

// Convert frontend time (02:00 PM) into MySQL time (14:00:00)
const convertTime = (timeSlot) => {
  const match = timeSlot.match(/^(0?[1-9]|1[0-2]):([0-5]\d)\s?(AM|PM)$/i);

  if (!match) return null;

  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const period = match[3].toUpperCase();

  if (period === "PM" && hours !== 12) hours += 12;
  if (period === "AM" && hours === 12) hours = 0;

  // Only allow 30-minute intervals
  if (minutes !== 0 && minutes !== 30) return null;

  // Shop hours: 7:00 AM to 9:00 PM
  // Last available starting time: 7:30 PM
  if (hours < 7 || hours > 19 || (hours === 19 && minutes > 30)) {
    return null;
  }

  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00`;
};

// Validate booking date
// Validate booking date (today or future only)
const isValidDate = (date) => {
  if (typeof date !== "string") return false;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;

  const parsedDate = new Date(`${date}T00:00:00Z`);

  if (
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== date
  ) {
    return false;
  }

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  return date >= today;
};

// Reject booking times that have already passed today
const isValidBookingTime = (date, time) => {
  const now = new Date();

  const manilaDateTime = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);

  const parts = Object.fromEntries(
    manilaDateTime.map(({ type, value }) => [type, value]),
  );

  const today = `${parts.year}-${parts.month}-${parts.day}`;

  // Future dates don't need a time comparison
  if (date > today) return true;

  const currentMinutes = Number(parts.hour) * 60 + Number(parts.minute);

  const [bookingHour, bookingMinute] = time.split(":").map(Number);

  const bookingMinutes = bookingHour * 60 + bookingMinute;

  return bookingMinutes > currentMinutes;
};

// Check whether a barber has an overlapping booking
const isBarberAvailable = async (
  connection,
  barberId,
  bookingDate,
  bookingTime,
) => {
  const requestedStart = `${bookingDate} ${bookingTime}`;

  const [conflicts] = await connection.execute(
    `SELECT id
     FROM bookings
     WHERE barber_id = ?
       AND status IN (
         'pending',
         'approved',
         'in_progress',
         'completed'
       )
       AND TIMESTAMP(booking_date, booking_time)
           < DATE_ADD(?, INTERVAL ? MINUTE)
       AND COALESCE(
         CASE
           WHEN status = 'completed' THEN completed_at
           ELSE NULL
         END,
         DATE_ADD(
           TIMESTAMP(booking_date, booking_time),
           INTERVAL reservation_minutes MINUTE
         )
       ) > ?
     LIMIT 1`,
    [barberId, requestedStart, RESERVATION_MINUTES, requestedStart],
  );

  return conflicts.length === 0;
};

router.get("/availability", async (req, res) => {
  try {
    const { barberId, date, timeSlot } = req.query;

    if (
      typeof barberId !== "string" ||
      typeof date !== "string" ||
      typeof timeSlot !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Barber, date, and time are required.",
      });
    }

    if (!isValidDate(date)) {
      return res.status(400).json({
        success: false,
        message: "Booking date cannot be in the past.",
      });
    }

    const bookingTime = convertTime(timeSlot);

    if (!bookingTime || !isValidBookingTime(date, bookingTime)) {
      return res.status(400).json({
        success: false,
        message: "Please select a valid future time slot.",
      });
    }

    let availableBarbers;

    if (barberId === "any") {
      [availableBarbers] = await db.execute(
        "SELECT id FROM barbers WHERE is_active = TRUE ORDER BY id",
      );
    } else {
      const selectedBarberId = Number(barberId);

      if (!Number.isSafeInteger(selectedBarberId) || selectedBarberId <= 0) {
        return res.status(400).json({
          success: false,
          message: "Please select a valid barber.",
        });
      }

      [availableBarbers] = await db.execute(
        "SELECT id FROM barbers WHERE id = ? AND is_active = TRUE",
        [selectedBarberId],
      );
    }

    for (const barber of availableBarbers) {
      if (await isBarberAvailable(db, barber.id, date, bookingTime)) {
        return res.status(200).json({ success: true, available: true });
      }
    }

    return res.status(200).json({
      success: true,
      available: false,
      message:
        barberId === "any"
          ? "No barber is available at that time. Please choose another date or time."
          : "This barber is unavailable at that time. Please choose another barber or time.",
    });
  } catch (error) {
    console.error("Barber availability check error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to verify barber availability. Please try again.",
    });
  }
});

// Generate a unique booking ticket
const generateBookingCode = () => {
  return `FZ-${crypto.randomInt(1000, 10000)}`;
};

router.get("/all", requireAdmin, async (req, res) => {
  try {
    const [bookings] = await db.query(`
      SELECT
        b.*,
        barbers.full_name AS barber_name,
        barbers.chair_label AS barber_chair
      FROM bookings b
      LEFT JOIN barbers
        ON b.barber_id = barbers.id
      ORDER BY b.created_at DESC
    `);
    const adminBookings = bookings.map((booking) => {
      const safeBooking = { ...booking };
      delete safeBooking.tracking_token_hash;
      return safeBooking;
    });

    res.status(200).json({
      success: true,
      data: adminBookings,
    });
  } catch (error) {
    console.error("Error fetching bookings:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve bookings.",
    });
  }
});

router.get(
  "/tracking",
  (req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.set("Vary", "Authorization");
    next();
  },
  trackingLimiter,
  async (req, res) => {
    try {
      const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(
        req.get("authorization") || "",
      );
      const tokenHash = match ? hashTrackingToken(match[1]) : null;

      if (!tokenHash) {
        return res.status(404).json({
          success: false,
          message: "Tracking link is invalid or unavailable.",
        });
      }

      const [bookings] = await db.execute(
        `SELECT
           b.booking_code,
           b.customer_name,
           barbers.display_name AS barber_name,
           DATE_FORMAT(b.booking_date, '%Y-%m-%d') AS booking_date,
           TIME_FORMAT(b.booking_time, '%H:%i:%s') AS booking_time,
           b.status,
           CASE
             WHEN b.status = 'rejected' THEN b.rejection_reason
             ELSE NULL
           END AS rejection_reason
         FROM bookings b
         LEFT JOIN barbers
           ON b.barber_id = barbers.id
         WHERE b.tracking_token_hash = ?
         LIMIT 1`,
        [tokenHash],
      );

      if (bookings.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Tracking link is invalid or unavailable.",
        });
      }

      const booking = bookings[0];

      return res.status(200).json({
        success: true,
        data: {
          bookingCode: booking.booking_code,
          customerName: booking.customer_name,
          barberName: booking.barber_name,
          bookingDate: booking.booking_date,
          bookingTime: booking.booking_time,
          status: booking.status,
          rejectionReason: booking.rejection_reason,
        },
      });
    } catch (error) {
      console.error("Booking tracking lookup error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to load booking status. Please try again.",
      });
    }
  },
);

router.get("/:bookingCode/receipt", requireAdmin, async (req, res, next) => {
  try {
    const [bookings] = await db.execute(
      "SELECT receipt_path FROM bookings WHERE booking_code = ?",
      [req.params.bookingCode],
    );

    if (bookings.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Booking not found.",
      });
    }

    const receiptPath = bookings[0].receipt_path;

    if (!receiptPath) {
      return res.status(404).json({
        success: false,
        message: "Receipt not found.",
      });
    }

    const filePath = resolveReceiptFilePath(receiptPath, RECEIPT_DIRECTORY);

    if (!filePath) {
      console.error("Invalid stored receipt path for booking:", req.params.bookingCode);
      return res.status(500).json({
        success: false,
        message: "Receipt image is unavailable.",
      });
    }

    return res.sendFile(
      filePath,
      {
        headers: {
          "Cache-Control": "private, no-store",
          "Content-Disposition": "inline",
          "X-Content-Type-Options": "nosniff",
        },
      },
      (error) => {
        if (!error) return;
        if (res.headersSent) return next(error);

        if (error.code === "ENOENT") {
          return res.status(410).json({
            success: false,
            message: "Receipt image is no longer available.",
          });
        }

        console.error("Receipt retrieval error:", error);
        return res.status(503).json({
          success: false,
          message: "Receipt image is temporarily unavailable.",
        });
      },
    );
  } catch (error) {
    console.error("Receipt lookup error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve receipt.",
    });
  }
});

// PATCH reject booking
router.patch("/:bookingCode/reject", requireAdmin, async (req, res) => {
  try {
    const { bookingCode } = req.params;
    const reason = req.body?.reason;

    if (typeof reason !== "string" || !reason.trim()) {
      return res.status(400).json({
        success: false,
        message: "A rejection reason is required.",
      });
    }

    const rejectionReason = reason.trim();

    if (rejectionReason.length > 2000) {
      return res.status(400).json({
        success: false,
        message: "Rejection reason is too long.",
      });
    }

    const [result] = await db.execute(
      `UPDATE bookings
       SET
         status = 'rejected',
         rejection_reason = ?,
         reviewed_at = CURRENT_TIMESTAMP
       WHERE booking_code = ?
         AND status = 'pending'`,
      [rejectionReason, bookingCode],
    );

    if (result.affectedRows === 0) {
      const [bookings] = await db.execute(
        `SELECT status
         FROM bookings
         WHERE booking_code = ?`,
        [bookingCode],
      );

      if (bookings.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Booking not found.",
        });
      }

      return res.status(409).json({
        success: false,
        message: "Only pending bookings can be rejected.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Booking rejected successfully.",
    });
  } catch (error) {
    console.error("Booking rejection error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to reject booking.",
    });
  }
});

// PATCH approve booking
router.patch("/:bookingCode/approve", requireAdmin, async (req, res) => {
  try {
    const { bookingCode } = req.params;

    const [result] = await db.execute(
      `UPDATE bookings
       SET
         status = 'approved',
         rejection_reason = NULL,
         reviewed_at = CURRENT_TIMESTAMP
       WHERE booking_code = ?
         AND status = 'pending'`,
      [bookingCode],
    );

    if (result.affectedRows === 0) {
      const [bookings] = await db.execute(
        `SELECT status
         FROM bookings
         WHERE booking_code = ?`,
        [bookingCode],
      );

      if (bookings.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Booking not found.",
        });
      }

      return res.status(409).json({
        success: false,
        message: "Only pending bookings can be approved.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Booking approved successfully.",
    });
  } catch (error) {
    console.error("Booking approval error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to approve booking.",
    });
  }
});

// PATCH start booking
router.patch("/:bookingCode/start", requireAdmin, async (req, res) => {
  try {
    const { bookingCode } = req.params;

    const [result] = await db.execute(
      `UPDATE bookings
       SET status = 'in_progress'
       WHERE booking_code = ?
         AND status = 'approved'`,
      [bookingCode],
    );

    if (result.affectedRows === 0) {
      const [bookings] = await db.execute(
        `SELECT status
         FROM bookings
         WHERE booking_code = ?`,
        [bookingCode],
      );

      if (bookings.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Booking not found.",
        });
      }

      return res.status(409).json({
        success: false,
        message: "Only approved bookings can be started.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Booking started successfully.",
    });
  } catch (error) {
    console.error("Booking start error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to start booking.",
    });
  }
});

// PATCH complete booking
router.patch("/:bookingCode/complete", requireAdmin, async (req, res) => {
  try {
    const { bookingCode } = req.params;

    const [result] = await db.execute(
      `UPDATE bookings
       SET
         status = 'completed',
         completed_at = CURRENT_TIMESTAMP
       WHERE booking_code = ?
         AND status = 'in_progress'`,
      [bookingCode],
    );

    if (result.affectedRows === 0) {
      const [bookings] = await db.execute(
        `SELECT status
         FROM bookings
         WHERE booking_code = ?`,
        [bookingCode],
      );

      if (bookings.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Booking not found.",
        });
      }

      return res.status(409).json({
        success: false,
        message: "Only in-progress bookings can be completed.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Booking completed successfully.",
    });
  } catch (error) {
    console.error("Booking completion error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to complete booking.",
    });
  }
});

// POST create booking
router.post("/", bookingLimiter, uploadReceipt, async (req, res) => {
  let connection;
  let transactionStarted = false;
  let bookingSaved = false;

  try {
    const {
      fullName,
      phone,
      haircutStyle,
      barberId,
      date,
      timeSlot,
      notes,
      gcashRef,
    } = req.body;

    // 1. Validate customer information
    const customerName = fullName?.trim();
    const customerMobile = normalizePhilippineMobileNumber(phone);
    const selectedHaircut = haircutStyle?.trim();
    const customerNotes = notes?.trim() || null;
    const paymentReference = gcashRef?.trim() || null;

    if (
      !customerName ||
      !phone ||
      !selectedHaircut ||
      !barberId ||
      !date ||
      !timeSlot
    ) {
      throw createError("Please complete all required booking fields.", 400);
    }

    if (!customerMobile) {
      throw createError(
        "Enter a valid Philippine mobile number, e.g. 09171234567 or +639171234567.",
        400,
      );
    }

    if (customerName.length > 100) {
      throw createError("Customer name is too long.", 400);
    }

    if (selectedHaircut.length > 100) {
      throw createError("Haircut style is too long.", 400);
    }

    if (customerNotes && customerNotes.length > 2000) {
      throw createError("Customer notes are too long.", 400);
    }

    if (paymentReference && paymentReference.length > 100) {
      throw createError("GCash reference is too long.", 400);
    }

    // 2. Validate date and time
    if (!isValidDate(date)) {
      throw createError("Booking date cannot be in the past.", 400);
    }

    const bookingTime = convertTime(timeSlot);

    if (!bookingTime) {
      throw createError("Invalid booking time slot.", 400);
    }

    if (!isValidBookingTime(date, bookingTime)) {
      throw createError(
        "This time slot has already passed. Please select a future time.",
        400,
      );
    }

    if (!req.file) {
      throw createError("A GCash receipt image is required.", 400);
    }

    // 3. Start database transaction
    connection = await db.getConnection();

    await connection.beginTransaction();
    transactionStarted = true;

    // 4. Lock barber records to prevent concurrent booking conflicts
    let availableBarbers = [];

    if (barberId === "any") {
      const [barbers] = await connection.execute(
        `SELECT id
         FROM barbers
         WHERE is_active = TRUE
         ORDER BY id
         FOR UPDATE`,
      );

      availableBarbers = barbers;
    } else {
      const selectedId = Number(barberId);

      if (!Number.isSafeInteger(selectedId) || selectedId <= 0) {
        throw createError("Invalid barber selection.", 400);
      }

      const [barbers] = await connection.execute(
        `SELECT id
         FROM barbers
         WHERE id = ? AND is_active = TRUE
         FOR UPDATE`,
        [selectedId],
      );

      if (barbers.length === 0) {
        throw createError("Selected barber is unavailable.", 404);
      }

      availableBarbers = barbers;
    }

    // 5. Find an available barber
    let assignedBarberId = null;

    for (const barber of availableBarbers) {
      const available = await isBarberAvailable(
        connection,
        barber.id,
        date,
        bookingTime,
      );

      if (available) {
        assignedBarberId = barber.id;
        break;
      }
    }

    if (!assignedBarberId) {
      throw createError(
        "No barber is available for the selected time slot.",
        409,
      );
    }

    // 6. Generate a unique booking code and insert booking
    let bookingCode;
    let trackingToken;
    let inserted = false;

    for (let attempt = 0; attempt < 10; attempt++) {
      bookingCode = generateBookingCode();
      const attemptTrackingToken = generateTrackingToken();

      try {
        await connection.execute(
          `INSERT INTO bookings (
            booking_code,
            customer_name,
            customer_mobile,
            barber_id,
            preferred_barber,
            haircut_style,
            booking_date,
            booking_time,
            reservation_minutes,
            customer_notes,
            haircut_price,
            downpayment_amount,
            remaining_balance,
            gcash_reference,
            receipt_path,
            status,
            tracking_token_hash
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            bookingCode,
            customerName,
            customerMobile,
            assignedBarberId,
            barberId !== "any",
            selectedHaircut,
            date,
            bookingTime,
            RESERVATION_MINUTES,
            customerNotes,
            HAIRCUT_PRICE,
            DOWNPAYMENT_AMOUNT,
            REMAINING_BALANCE,
            paymentReference,
            req.file.receiptPath,
            "pending",
            hashTrackingToken(attemptTrackingToken),
          ],
        );

        trackingToken = attemptTrackingToken;
        inserted = true;
        break;
      } catch (error) {
        if (error.code !== "ER_DUP_ENTRY") {
          throw error;
        }
      }
    }

    if (!inserted) {
      throw createError(
        "Unable to generate a booking ticket. Please try again.",
        500,
      );
    }

    // 7. Commit transaction
    await connection.commit();
    bookingSaved = true;
    const clientUrl = (
      process.env.CLIENT_URL || "http://localhost:5173"
    ).replace(/\/+$/, "");

    return res.status(201).json({
      success: true,
      message: "Booking submitted successfully!",
      data: {
        bookingCode,
        trackingUrl: `${clientUrl}/#/booking-tracking/${trackingToken}`,
        barberId: assignedBarberId,
        bookingDate: date,
        bookingTime,
        reservationMinutes: RESERVATION_MINUTES,
        haircutPrice: HAIRCUT_PRICE,
        downpaymentAmount: DOWNPAYMENT_AMOUNT,
        remainingBalance: REMAINING_BALANCE,
        status: "pending",
      },
    });
  } catch (error) {
    if (connection && transactionStarted) {
      await connection.rollback();
    }

    console.error("Booking creation error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode
        ? error.message
        : "Unable to create booking. Please try again.",
    });
  } finally {
    if (connection) {
      connection.release();
    }

    // Remove uploaded receipt if the booking was not saved
    if (!bookingSaved && req.file?.path) {
      try {
        await fs.promises.unlink(req.file.path);
      } catch (error) {
        if (error.code !== "ENOENT") {
          console.error("Receipt cleanup error:", error);
        }
      }
    }
  }
});

module.exports = router;
