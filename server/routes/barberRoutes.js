const express = require("express");
const db = require("../config/db");
const requireAdmin = require("../middleware/requireAdmin");

const router = express.Router();

function normalizeChairNumber(value) {
  if (typeof value !== "string") return null;

  const match = /^(?:chair[\s-]+)?(\d+)$/i.exec(value.trim());
  if (!match) return null;

  const number = match[1].replace(/^0+(?=\d)/, "");
  if (number === "0" || number.length > 14) return null;

  const formattedNumber = number.padStart(2, "0");

  return {
    chairCode: `CHAIR-${formattedNumber}`,
    chairLabel: `Chair ${formattedNumber}`,
  };
}

function parseBarberInput(body) {
  const fullName =
    typeof body?.full_name === "string" ? body.full_name.trim() : "";
  const chairValue =
    typeof body?.chair_label === "string" ? body.chair_label.trim() : "";
  const chair = normalizeChairNumber(chairValue);

  if (!fullName || fullName.length > 100 || !chair) return null;

  return {
    fullName,
    chairCode: chair.chairCode,
    chairLabel: chair.chairLabel,
    displayName: `${fullName} - ${chair.chairLabel}`,
  };
}

router.get("/", async (req, res) => {
  try {
    const [barbers] = await db.query(
      "SELECT * FROM barbers WHERE is_active = TRUE",
    );

    res.status(200).json({
      success: true,
      data: barbers,
    });
  } catch (error) {
    console.error("Failed to fetch barbers:", error);

    res.status(500).json({
      success: false,
      message: "Failed to retrieve barbers.",
    });
  }
});

router.get("/all", requireAdmin, async (req, res) => {
  try {
    const [barbers] = await db.query("SELECT * FROM barbers ORDER BY id ASC");

    res.status(200).json({
      success: true,
      data: barbers,
    });
  } catch (error) {
    console.error("Failed to fetch all barbers:", error);

    res.status(500).json({
      success: false,
      message: "Failed to retrieve barbers.",
    });
  }
});

router.post("/", requireAdmin, async (req, res) => {
  const barberInput = parseBarberInput(req.body);
  if (!barberInput) {
    return res.status(400).json({
      success: false,
      message: "A valid barber name and chair number are required.",
    });
  }

  try {
    const [barbers] = await db.query("SELECT id, chair_code FROM barbers");
    if (
      barbers.some(
        (barber) =>
          normalizeChairNumber(barber.chair_code)?.chairCode ===
          barberInput.chairCode,
      )
    ) {
      return res.status(409).json({
        success: false,
        message: "This chair number is already assigned.",
      });
    }

    const [result] = await db.query(
      `INSERT INTO barbers
      (full_name, chair_code, chair_label, display_name)
     VALUES (?, ?, ?, ?)`,
      [
        barberInput.fullName,
        barberInput.chairCode,
        barberInput.chairLabel,
        barberInput.displayName,
      ],
    );

    res.status(201).json({
      success: true,
      message: "Barber added successfully.",
      barberId: result.insertId,
    });
  } catch (error) {
    console.error("Failed to add barber:", error);

    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        message: "This chair number is already assigned.",
      });
    }

    res.status(500).json({
      success: false,
      message: "Failed to add barber.",
    });
  }
});

router.delete("/:id/permanent", requireAdmin, async (req, res) => {
  const { id } = req.params;

  if (!Number.isInteger(Number(id)) || Number(id) <= 0) {
    return res.status(400).json({
      success: false,
      message: "Invalid barber ID.",
    });
  }

  try {
    const [bookings] = await db.query(
      "SELECT id FROM bookings WHERE barber_id = ? LIMIT 1",
      [id],
    );

    if (bookings.length > 0) {
      return res.status(409).json({
        success: false,
        message:
          "This barber has booking history and cannot be deleted. Mark the barber unavailable to preserve that history.",
      });
    }

    const [result] = await db.query("DELETE FROM barbers WHERE id = ?", [id]);

    if (result.affectedRows === 0) {
      return res.status(404).json({
        success: false,
        message: "Barber not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Barber permanently deleted.",
    });
  } catch (error) {
    console.error("Failed to permanently delete barber:", error);

    if (error.code === "ER_ROW_IS_REFERENCED_2" || error.errno === 1451) {
      return res.status(409).json({
        success: false,
        message:
          "This barber has booking history and cannot be deleted. Mark the barber unavailable to preserve that history.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Failed to permanently delete barber.",
    });
  }
});

router.delete("/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;

  // Validate barber ID
  if (!Number.isInteger(Number(id)) || Number(id) <= 0) {
    return res.status(400).json({
      success: false,
      message: "Invalid barber ID.",
    });
  }

  try {
    const [result] = await db.query(
      "UPDATE barbers SET is_active = FALSE WHERE id = ? AND is_active = TRUE",
      [id],
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({
        success: false,
        message: "Barber not found or already inactive.",
      });
    }

    res.status(200).json({
      success: true,
      message: "Barber deactivated successfully.",
    });
  } catch (error) {
    console.error("Failed to deactivate barber:", error);

    res.status(500).json({
      success: false,
      message: "Failed to deactivate barber.",
    });
  }
});

router.patch("/:id/activate", requireAdmin, async (req, res) => {
  const { id } = req.params;

  // Validate barber ID
  if (!Number.isInteger(Number(id)) || Number(id) <= 0) {
    return res.status(400).json({
      success: false,
      message: "Invalid barber ID.",
    });
  }

  try {
    const [result] = await db.query(
      "UPDATE barbers SET is_active = TRUE WHERE id = ? AND is_active = FALSE",
      [id],
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({
        success: false,
        message: "Barber not found or already active.",
      });
    }

    res.status(200).json({
      success: true,
      message: "Barber reactivated successfully.",
    });
  } catch (error) {
    console.error("Failed to reactivate barber:", error);

    res.status(500).json({
      success: false,
      message: "Failed to reactivate barber.",
    });
  }
});

router.put("/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;

  // Validate barber ID
  if (!Number.isInteger(Number(id)) || Number(id) <= 0) {
    return res.status(400).json({
      success: false,
      message: "Invalid barber ID.",
    });
  }

  const barber = parseBarberInput(req.body);
  if (!barber) {
    return res.status(400).json({
      success: false,
      message: "A valid barber name and chair number are required.",
    });
  }

  try {
    const [barbers] = await db.query("SELECT id, chair_code FROM barbers");
    if (!barbers.some((existingBarber) => String(existingBarber.id) === id)) {
      return res.status(404).json({
        success: false,
        message: "Barber not found.",
      });
    }

    if (
      barbers.some(
        (existingBarber) =>
          String(existingBarber.id) !== id &&
          normalizeChairNumber(existingBarber.chair_code)?.chairCode ===
          barber.chairCode,
      )
    ) {
      return res.status(409).json({
        success: false,
        message: "This chair number is already assigned.",
      });
    }

    const [result] = await db.query(
      `UPDATE barbers
       SET full_name = ?, chair_code = ?, chair_label = ?, display_name = ?
       WHERE id = ?`,
      [
        barber.fullName,
        barber.chairCode,
        barber.chairLabel,
        barber.displayName,
        id,
      ],
    );

    if (result.affectedRows === 0) {
      const [barbers] = await db.query("SELECT id FROM barbers WHERE id = ?", [
        id,
      ]);

      if (barbers.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Barber not found.",
        });
      }
    }

    res.status(200).json({
      success: true,
      message: "Barber updated successfully.",
    });
  } catch (error) {
    console.error("Failed to update barber:", error);

    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        message: "This chair number is already assigned.",
      });
    }

    res.status(500).json({
      success: false,
      message: "Failed to update barber.",
    });
  }
});

module.exports = router;
