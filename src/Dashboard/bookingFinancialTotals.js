const FINANCIAL_STATUSES = new Set(["approved", "in_progress", "completed"]);

export function calculateFinancialTotals(bookings) {
  return bookings.reduce(
    (totals, booking) => {
      if (!FINANCIAL_STATUSES.has(booking.status)) return totals;

      totals.verifiedDeposits += booking.downpayment;
      totals.expectedShopBalance += booking.balanceDue;
      return totals;
    },
    { verifiedDeposits: 0, expectedShopBalance: 0 },
  );
}
