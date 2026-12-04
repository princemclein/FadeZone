import assert from "node:assert/strict";
import test from "node:test";
import { calculateFinancialTotals } from "./bookingFinancialTotals.js";

test("includes each approved or serviced booking and excludes pending/rejected", () => {
  const bookings = [
    { status: "pending", downpayment: 60, balanceDue: 90 },
    { status: "approved", downpayment: 60, balanceDue: 90 },
    { status: "in_progress", downpayment: 70, balanceDue: 80 },
    { status: "completed", downpayment: 50, balanceDue: 100 },
    { status: "rejected", downpayment: 60, balanceDue: 90 },
  ];

  assert.deepEqual(calculateFinancialTotals(bookings), {
    verifiedDeposits: 180,
    expectedShopBalance: 270,
  });
});
