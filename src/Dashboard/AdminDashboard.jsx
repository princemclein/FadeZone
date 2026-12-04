import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import Container from "../components/Container";
import AdminLogin from "./AdminLogin";
import BookingCard from "./BookingCard";
import ReceiptModal from "./ReceiptModal";
import { calculateFinancialTotals } from "./bookingFinancialTotals";

const API_URL = import.meta.env.VITE_API_URL;

const FILTER_TABS = [
  { key: "pending", label: "Pending Verification" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
  { key: "all", label: "All Records" },
];

// Include the Http Only authentication cookie in admin requests.
async function adminFetch(endpoint, options = {}) {
  return fetch(`${API_URL}${endpoint}`, {
    ...options,
    credentials: "include",
  });
}

function formatBarberOption(barber) {
  return `${barber.fullName} (${barber.chairLabel})`;
}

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

function formatBookingDate(value) {
  if (!value) return "";

  const date = new Date(value);

  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function formatBookingTime(value) {
  if (!value) return "";

  const [hours, minutes] = value.split(":").map(Number);

  const date = new Date();
  date.setHours(hours, minutes, 0, 0);

  return date.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatSubmittedAt(value) {
  if (!value) return "";

  return new Date(value).toLocaleString("en-US", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatBooking(booking) {
  return {
    id: booking.booking_code,
    fullName: booking.customer_name,
    phone: booking.customer_mobile,
    haircutStyle: booking.haircut_style,
    barber: booking.barber_name
      ? `${booking.barber_name} (${booking.barber_chair})`
      : "Unassigned",
    date: formatBookingDate(booking.booking_date),
    timeSlot: formatBookingTime(booking.booking_time),
    downpayment: Number(booking.downpayment_amount),
    balanceDue: Number(booking.remaining_balance),
    gcashRef: booking.gcash_reference || "",
    receiptUrl: booking.receipt_path
      ? `${API_URL}/bookings/${encodeURIComponent(booking.booking_code)}/receipt`
      : null,
    status: booking.status,
    notes: booking.customer_notes || "",
    submittedAt: formatSubmittedAt(booking.created_at),
  };
}

async function fetchBookingList() {
  const response = await adminFetch("/bookings/all");
  const result = await response.json();

  if (!response.ok) {
    throw new Error(result.message || "Failed to fetch bookings.");
  }

  return result.data.map(formatBooking);
}

export default function AdminDashboard() {
  const [adminUser, setAdminUser] = useState(null);
  const [isCheckingSession, setIsCheckingSession] = useState(true);

  const [bookings, setBookings] = useState([]);
  const [barbers, setBarbers] = useState([]);

  const [isLoadingBookings, setIsLoadingBookings] = useState(true);
  const [bookingError, setBookingError] = useState("");

  const [newBarberName, setNewBarberName] = useState("");
  const [newChairLabel, setNewChairLabel] = useState("");
  const [barberFeedback, setBarberFeedback] = useState("");

  const [editingBarberId, setEditingBarberId] = useState(null);
  const [editBarberName, setEditBarberName] = useState("");
  const [editChairLabel, setEditChairLabel] = useState("");

  const [activeTab, setActiveTab] = useState("pending");
  const [searchQuery, setSearchQuery] = useState("");
  const [barberFilter, setBarberFilter] = useState("All Chairs");
  const [selectedReceiptBooking, setSelectedReceiptBooking] = useState(null);
  const [rejectionBookingId, setRejectionBookingId] = useState(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [rejectionError, setRejectionError] = useState("");
  const [isSubmittingRejection, setIsSubmittingRejection] = useState(false);

  // Restore an existing admin session when the dashboard loads.
  useEffect(() => {
    const checkAdminSession = async () => {
      try {
        const response = await adminFetch("/admin/me");
        const result = await response.json();

        if (!response.ok) {
          setAdminUser(null);
          return;
        }

        setAdminUser(result.user);
      } catch (error) {
        console.error("Error checking admin session:", error);
        setAdminUser(null);
      } finally {
        setIsCheckingSession(false);
      }
    };

    checkAdminSession();
  }, []);

  // Load protected dashboard data only after authentication succeeds.
  useEffect(() => {
    if (isCheckingSession || !adminUser) return;

    const fetchBarbers = async () => {
      try {
        const response = await adminFetch("/barbers/all");
        const result = await response.json();

        if (!response.ok) {
          throw new Error(result.message || "Failed to fetch barbers.");
        }

        const formattedBarbers = result.data.map((barber) => ({
          id: barber.id,
          fullName: barber.full_name,
          chairCode: barber.chair_code,
          chairLabel: barber.chair_label,
          displayName: barber.display_name,
          isActive: Boolean(barber.is_active),
        }));

        setBarbers(formattedBarbers);
      } catch (error) {
        console.error("Error fetching barbers:", error);
        setBarberFeedback(error.message || "Unable to load barbers.");
      }
    };

    const fetchBookings = async () => {
      try {
        setIsLoadingBookings(true);
        setBookingError("");
        setBookings(await fetchBookingList());
      } catch (error) {
        console.error("Error fetching bookings:", error);
        setBookingError(error.message || "Unable to load bookings.");
      } finally {
        setIsLoadingBookings(false);
      }
    };

    fetchBarbers();
    fetchBookings();
  }, [adminUser, isCheckingSession]);

  const barberOptions = useMemo(() => {
    const activeLabels = barbers
      .filter((b) => b.isActive)
      .map(formatBarberOption);

    return ["All Chairs", ...activeLabels, "Any Available Barber"];
  }, [barbers]);

  const stats = useMemo(() => {
    const pending = bookings.filter((b) => b.status === "pending").length;
    const approvedList = bookings.filter((b) => b.status === "approved");
    const rejected = bookings.filter((b) => b.status === "rejected").length;
    const { verifiedDeposits, expectedShopBalance } =
      calculateFinancialTotals(bookings);

    return {
      pending,
      approved: approvedList.length,
      rejected,
      all: bookings.length,
      verifiedDeposits,
      expectedShopBalance,
    };
  }, [bookings]);

  const filteredBookings = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return bookings.filter((booking) => {
      const matchesTab =
        activeTab === "all" ? true : booking.status === activeTab;

      const matchesBarber =
        barberFilter === "All Chairs" ? true : booking.barber === barberFilter;

      const matchesQuery =
        !query ||
        booking.fullName.toLowerCase().includes(query) ||
        booking.id.toLowerCase().includes(query) ||
        booking.phone.toLowerCase().includes(query) ||
        (booking.gcashRef && booking.gcashRef.toLowerCase().includes(query));

      return matchesTab && matchesBarber && matchesQuery;
    });
  }, [bookings, activeTab, barberFilter, searchQuery]);

  const handleAddBarber = async (e) => {
    e.preventDefault();

    const trimmedName = newBarberName.trim();
    if (!trimmedName || trimmedName.length > 100) {
      setBarberFeedback("Enter a barber name up to 100 characters.");
      return;
    }

    const usedChairCodes = new Set(
      barbers
        .map((barber) => normalizeChairNumber(barber.chairCode)?.chairCode)
        .filter(Boolean),
    );

    let nextChairNumber = 1;
    while (
      usedChairCodes.has(
        normalizeChairNumber(String(nextChairNumber))?.chairCode,
      )
    ) {
      nextChairNumber++;
    }

    const formattedChairNumber = String(nextChairNumber).padStart(2, "0");
    const chair = normalizeChairNumber(
      newChairLabel.trim() || `Chair ${formattedChairNumber}`,
    );

    if (!chair) {
      setBarberFeedback("Enter a valid chair number, such as 05.");
      return;
    }

    if (usedChairCodes.has(chair.chairCode)) {
      setBarberFeedback("That chair number is already assigned.");
      return;
    }

    const displayName = `${trimmedName} - ${chair.chairLabel}`;

    try {
      const response = await adminFetch("/barbers", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          full_name: trimmedName,
          chair_code: chair.chairCode,
          chair_label: chair.chairLabel,
          display_name: displayName,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || "Failed to add barber.");
      }

      const newBarber = {
        id: result.barberId,
        fullName: trimmedName,
        chairCode: chair.chairCode,
        chairLabel: chair.chairLabel,
        displayName,
        isActive: true,
      };

      setBarbers((prev) => [...prev, newBarber]);
      setNewBarberName("");
      setNewChairLabel("");
      setBarberFeedback(`Added ${formatBarberOption(newBarber)}.`);
    } catch (error) {
      console.error("Error adding barber:", error);
      setBarberFeedback(error.message || "Unable to add barber.");
    }
  };

  const handleSetBarberUnavailable = async (barberId) => {
    const target = barbers.find((b) => b.id === barberId);
    if (!target) return;

    const formatted = formatBarberOption(target);

    try {
      const response = await adminFetch(`/barbers/${barberId}`, {
        method: "DELETE",
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || "Failed to mark barber unavailable.");
      }

      if (barberFilter === formatted) {
        setBarberFilter("All Chairs");
      }

      setBarbers((prev) =>
        prev.map((b) =>
          b.id === barberId ? { ...b, isActive: false } : b,
        ),
      );

      setBarberFeedback(`${formatted} is now unavailable.`);
    } catch (error) {
      console.error("Error marking barber unavailable:", error);
      setBarberFeedback(error.message || "Unable to mark barber unavailable.");
    }
  };

  const handleSetBarberAvailable = async (barberId) => {
    const target = barbers.find((b) => b.id === barberId);
    if (!target) return;

    const formatted = formatBarberOption(target);

    try {
      const response = await adminFetch(`/barbers/${barberId}/activate`, {
        method: "PATCH",
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || "Failed to mark barber available.");
      }

      setBarbers((prev) =>
        prev.map((b) =>
          b.id === barberId ? { ...b, isActive: true } : b,
        ),
      );

      setBarberFeedback(`${formatted} is now available.`);
    } catch (error) {
      console.error("Error marking barber available:", error);
      setBarberFeedback(error.message || "Unable to mark barber available.");
    }
  };

  const handleEditBarber = async (barberId) => {
    const trimmedName = editBarberName.trim();
    const chair = normalizeChairNumber(editChairLabel);

    if (!trimmedName || trimmedName.length > 100) {
      setBarberFeedback("Enter a barber name up to 100 characters.");
      return;
    }

    if (!chair) {
      setBarberFeedback("Enter a valid chair number, such as 05.");
      return;
    }

    if (
      barbers.some(
        (barber) =>
          barber.id !== barberId &&
          normalizeChairNumber(barber.chairCode)?.chairCode ===
            chair.chairCode,
      )
    ) {
      setBarberFeedback("That chair number is already assigned.");
      return;
    }

    const displayName = `${trimmedName} - ${chair.chairLabel}`;

    try {
      const response = await adminFetch(`/barbers/${barberId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          full_name: trimmedName,
          chair_code: chair.chairCode,
          chair_label: chair.chairLabel,
          display_name: displayName,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || "Failed to update barber.");
      }

      setBarbers((prev) =>
        prev.map((barber) =>
          barber.id === barberId
            ? {
                ...barber,
                fullName: trimmedName,
                chairCode: chair.chairCode,
                chairLabel: chair.chairLabel,
                displayName,
              }
            : barber,
        ),
      );

      setEditingBarberId(null);
      setBarberFeedback("Barber updated successfully.");
    } catch (error) {
      console.error("Error updating barber:", error);
      setBarberFeedback(error.message || "Unable to update barber.");
    }
  };

  const handlePermanentDeleteBarber = async (barberId) => {
    const target = barbers.find((barber) => barber.id === barberId);
    if (!target) return;

    const formatted = formatBarberOption(target);
    if (
      !window.confirm(
        `Permanently delete ${formatted}? Barbers with booking history cannot be deleted.`,
      )
    ) {
      return;
    }

    try {
      const response = await adminFetch(
        `/barbers/${barberId}/permanent`,
        { method: "DELETE" },
      );
      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.message || "Failed to permanently delete barber.",
        );
      }

      setBarbers((prev) => prev.filter((barber) => barber.id !== barberId));
      if (barberFilter === formatted) {
        setBarberFilter("All Chairs");
      }
      setEditingBarberId(null);
      setBarberFeedback(`Deleted ${formatted}.`);
    } catch (error) {
      console.error("Error permanently deleting barber:", error);
      setBarberFeedback(
        error.message || "Unable to permanently delete barber.",
      );
    }
  };

  const refreshBookings = async () => {
    setIsLoadingBookings(true);
    setBookingError("");

    try {
      setBookings(await fetchBookingList());
      return true;
    } catch (error) {
      console.error("Error refreshing bookings:", error);
      setBookingError(error.message || "Unable to refresh bookings.");
      return false;
    } finally {
      setIsLoadingBookings(false);
    }
  };

  const refreshAfterConflict = async (response) => {
    if (response.status !== 409) return false;

    const refreshed = await refreshBookings();

    window.alert(
      refreshed
        ? "This booking was updated elsewhere. The booking list has been refreshed."
        : "This booking was updated elsewhere, but the list could not be refreshed. Please reload the dashboard.",
    );

    return true;
  };

  const handleApprove = async (bookingId) => {
    try {
      const response = await adminFetch(
        `/bookings/${bookingId}/approve`,
        { method: "PATCH" },
      );

      const result = await response.json();

      if (!response.ok) {
        if (await refreshAfterConflict(response)) return;
        throw new Error(result.message || "Failed to approve booking.");
      }

      setBookings((prev) =>
        prev.map((booking) =>
          booking.id === bookingId
            ? { ...booking, status: "approved" }
            : booking,
        ),
      );
    } catch (error) {
      console.error("Error approving booking:", error);
      window.alert(error.message || "Unable to approve booking.");
    }
  };

  const handleReject = (bookingId) => {
    setRejectionBookingId(bookingId);
    setRejectionReason("");
    setRejectionError("");
  };

  const closeRejectionDialog = () => {
    setRejectionBookingId(null);
    setRejectionReason("");
    setRejectionError("");
  };

  const submitRejection = async (event) => {
    event.preventDefault();

    const trimmedReason = rejectionReason.trim();
    if (!trimmedReason) {
      setRejectionError("Enter a reason before rejecting this booking.");
      return;
    }

    if (trimmedReason.length > 2000) {
      setRejectionError("Rejection reason cannot exceed 2,000 characters.");
      return;
    }

    setIsSubmittingRejection(true);
    setRejectionError("");

    try {
      const response = await adminFetch(
        `/bookings/${rejectionBookingId}/reject`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: trimmedReason }),
        },
      );

      const result = await response.json();

      if (!response.ok) {
        if (response.status === 409) {
          await refreshAfterConflict(response);
          setRejectionError(
            result.message || "This booking can no longer be rejected.",
          );
          return;
        }
        throw new Error(result.message || "Failed to reject booking.");
      }

      setBookings((prev) =>
        prev.map((booking) =>
          booking.id === rejectionBookingId
            ? {
                ...booking,
                status: "rejected",
                rejectionReason: trimmedReason,
              }
            : booking,
        ),
      );
      closeRejectionDialog();
    } catch (error) {
      setRejectionError(error.message || "Unable to reject booking.");
    } finally {
      setIsSubmittingRejection(false);
    }
  };

  const handleComplete = async (bookingId) => {
    try {
      const response = await adminFetch(
        `/bookings/${bookingId}/complete`,
        { method: "PATCH" },
      );

      const result = await response.json();

      if (!response.ok) {
        if (await refreshAfterConflict(response)) return;
        throw new Error(result.message || "Failed to complete booking.");
      }

      setBookings((prev) =>
        prev.map((booking) =>
          booking.id === bookingId
            ? { ...booking, status: "completed" }
            : booking,
        ),
      );
    } catch (error) {
      console.error("Error completing booking:", error);
      window.alert(error.message || "Unable to complete booking.");
    }
  };

  const handleStart = async (bookingId) => {
    try {
      const response = await adminFetch(
        `/bookings/${bookingId}/start`,
        { method: "PATCH" },
      );

      const result = await response.json();

      if (!response.ok) {
        if (await refreshAfterConflict(response)) return;
        throw new Error(result.message || "Failed to start booking.");
      }

      setBookings((prev) =>
        prev.map((booking) =>
          booking.id === bookingId
            ? { ...booking, status: "in_progress" }
            : booking,
        ),
      );
    } catch (error) {
      console.error("Error starting booking:", error);
      window.alert(error.message || "Unable to start booking.");
    }
  };

  // End the server-side session before returning to the login screen.
  const handleLogout = async () => {
    try {
      const response = await adminFetch("/admin/logout", {
        method: "POST",
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || "Unable to log out.");
      }

      setAdminUser(null);
      setBookings([]);
      setBarbers([]);
      setSelectedReceiptBooking(null);
      closeRejectionDialog();
    } catch (error) {
      console.error("Admin logout error:", error);
      window.alert(error.message || "Unable to log out.");
    }
  };

  // Avoid briefly showing the login screen while checking the cookie.
  if (isCheckingSession) {
    return (
      <section className="flex min-h-screen items-center justify-center bg-fadezone-background text-fadezone-text">
        <p className="font-body text-xs font-bold uppercase tracking-[0.2em] text-fadezone-accent">
          Verifying Admin Session...
        </p>
      </section>
    );
  }

  if (!adminUser) {
    return <AdminLogin onLoginSuccess={(user) => setAdminUser(user)} />;
  }

  return (
    <section className="min-h-screen bg-fadezone-background py-10 text-fadezone-text sm:py-14">
      <Container>
        {/* Top Dispatch Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-dashed border-fadezone-text/25 pb-6">
          <div>
            <p className="font-body text-xs font-bold uppercase tracking-[0.25em] text-fadezone-accent">
              FadeZone Subic • Shop Dispatch ({adminUser.username})
            </p>
            <h1 className="mt-1 font-heading text-4xl uppercase tracking-wide sm:text-5xl">
              Booking Verification
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/"
              className="border border-fadezone-text/30 bg-fadezone-surface px-4 py-2.5 font-body text-xs font-bold uppercase tracking-[0.2em] text-fadezone-text/80 transition-colors hover:border-fadezone-accent hover:text-fadezone-accent"
            >
              View Public Site
            </Link>

            <button
              type="button"
              onClick={handleLogout}
              className="border border-fadezone-accent bg-fadezone-accent px-5 py-2.5 font-body text-xs font-bold uppercase tracking-[0.2em] text-fadezone-text transition-colors hover:bg-fadezone-background hover:text-fadezone-accent"
            >
              Lock Dispatch
            </button>
          </div>
        </div>

        {/* Summary Metrics Strip */}
        <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="border border-fadezone-accent/50 bg-fadezone-surface p-4">
            <p className="font-body text-[10px] font-bold uppercase tracking-[0.22em] text-fadezone-accent">
              Pending Verification
            </p>
            <p className="mt-2 font-heading text-4xl text-fadezone-text">
              {stats.pending}
            </p>
            <p className="mt-1 font-body text-[10px] uppercase tracking-[0.16em] text-fadezone-text/55">
              Awaiting GCash check
            </p>
          </div>

          <div className="border border-dashed border-fadezone-text/25 bg-fadezone-surface p-4">
            <p className="font-body text-[10px] font-bold uppercase tracking-[0.22em] text-fadezone-text/65">
              Approved Slots
            </p>
            <p className="mt-2 font-heading text-4xl text-fadezone-text">
              {stats.approved}
            </p>
            <p className="mt-1 font-body text-[10px] uppercase tracking-[0.16em] text-fadezone-text/55">
              Locked in schedule
            </p>
          </div>

          <div className="border border-dashed border-fadezone-text/25 bg-fadezone-surface p-4">
            <p className="font-body text-[10px] font-bold uppercase tracking-[0.22em] text-fadezone-text/65">
              GCash Collected
            </p>
            <p className="mt-2 font-heading text-4xl text-fadezone-accent">
              ₱{stats.verifiedDeposits}
            </p>
            <p className="mt-1 font-body text-[10px] uppercase tracking-[0.16em] text-fadezone-text/55">
              40% verified deposits
            </p>
          </div>

          <div className="border border-dashed border-fadezone-text/25 bg-fadezone-surface p-4">
            <p className="font-body text-[10px] font-bold uppercase tracking-[0.22em] text-fadezone-text/65">
              Balance Due at Shop
            </p>
            <p className="mt-2 font-heading text-4xl text-fadezone-text">
              ₱{stats.expectedShopBalance}
            </p>
            <p className="mt-1 font-body text-[10px] uppercase tracking-[0.16em] text-fadezone-text/55">
              ₱90 per approved cut
            </p>
          </div>
        </div>

        {/* Barber & Chair Management */}
        <div className="mt-8 border border-dashed border-fadezone-text/25 bg-fadezone-surface p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-dashed border-fadezone-text/20 pb-3">
            <div>
              <p className="font-body text-[10px] font-bold uppercase tracking-[0.22em] text-fadezone-accent">
                Roster & Chair Assignment
              </p>
              <h2 className="font-heading text-2xl uppercase tracking-wide">
                Manage Barbers
              </h2>
            </div>

            {barberFeedback && (
              <p className="font-body text-xs uppercase tracking-[0.14em] text-fadezone-accent">
                {barberFeedback}
              </p>
            )}
          </div>

          <form
            onSubmit={handleAddBarber}
            className="mt-4 grid gap-3 sm:grid-cols-[1fr_180px_auto]"
          >
            <input
              type="text"
              value={newBarberName}
              onChange={(e) => setNewBarberName(e.target.value)}
              placeholder="New barber full name (e.g., Carlo Reyes)"
              maxLength={100}
              required
              className="border border-fadezone-text/25 bg-fadezone-background px-4 py-2.5 font-body text-xs tracking-[0.12em] text-fadezone-text placeholder:text-fadezone-text/40 focus:border-fadezone-accent focus:outline-none"
            />

            <input
              type="text"
              value={newChairLabel}
              onChange={(e) => setNewChairLabel(e.target.value)}
              placeholder="Chair (e.g., Chair 04)"
              className="border border-fadezone-text/25 bg-fadezone-background px-4 py-2.5 font-body text-xs tracking-[0.12em] text-fadezone-text placeholder:text-fadezone-text/40 focus:border-fadezone-accent focus:outline-none"
            />

            <button
              type="submit"
              className="border border-fadezone-accent bg-fadezone-accent px-5 py-2.5 font-body text-xs font-bold uppercase tracking-[0.2em] text-fadezone-text transition-colors hover:bg-fadezone-background hover:text-fadezone-accent"
            >
              + Add Barber
            </button>
          </form>

          <div className="mt-4 flex flex-wrap gap-2.5">
            {barbers.map((barber) => (
              <div
                key={barber.id}
                className={`flex items-center gap-3 border px-3.5 py-2 font-body text-xs uppercase tracking-[0.14em] ${
                  barber.isActive
                    ? "border-fadezone-text/25 bg-fadezone-background text-fadezone-text"
                    : "border-dashed border-fadezone-text/20 bg-fadezone-background/40 text-fadezone-text/45 line-through"
                }`}
              >
                {editingBarberId === barber.id ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={editBarberName}
                        onChange={(e) => setEditBarberName(e.target.value)}
                        placeholder="Barber full name"
                        aria-label="Barber full name"
                        maxLength={100}
                        className="w-36 border border-fadezone-text/25 bg-fadezone-surface px-2 py-1 text-xs"
                      />

                      <input
                        type="text"
                        value={editChairLabel}
                        onChange={(e) => setEditChairLabel(e.target.value)}
                        placeholder="Chair number (e.g. 05)"
                        aria-label="Chair number"
                        inputMode="numeric"
                        className="w-36 border border-fadezone-text/25 bg-fadezone-surface px-2 py-1 text-xs"
                      />

                      <button
                        type="button"
                        onClick={() => handleEditBarber(barber.id)}
                        className="border border-fadezone-accent px-2 py-1 text-[10px] font-bold"
                      >
                        Save
                      </button>

                      <button
                        type="button"
                        onClick={() => setEditingBarberId(null)}
                        className="border border-fadezone-text/25 px-2 py-1 text-[10px] font-bold"
                      >
                        Cancel
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => handlePermanentDeleteBarber(barber.id)}
                      className="border border-red-500/60 px-2 py-1 text-[10px] font-bold text-red-300 hover:bg-red-950/40"
                    >
                      Delete Barber
                    </button>
                  </>
                ) : (
                  <>
                    <span>{formatBarberOption(barber)}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBarberId(barber.id);
                        setEditBarberName(barber.fullName);
                        setEditChairLabel(barber.chairLabel);
                        setBarberFeedback("");
                      }}
                      className="border border-fadezone-accent/50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-fadezone-accent transition-colors hover:bg-fadezone-accent hover:text-fadezone-text"
                    >
                      Edit
                    </button>
                  </>
                )}

                {barber.isActive ? (
                  <button
                    type="button"
                    onClick={() => handleSetBarberUnavailable(barber.id)}
                    className="border border-fadezone-text/25 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-fadezone-text/75 transition-colors hover:border-red-400 hover:text-red-400"
                  >
                    Unavailable
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSetBarberAvailable(barber.id)}
                    className="border border-fadezone-accent/50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-fadezone-accent no-underline transition-colors hover:bg-fadezone-accent hover:text-fadezone-text"
                  >
                    Available
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Filter Tabs + Search & Chair Filter */}
        <div className="mt-8 border border-dashed border-fadezone-text/25 bg-fadezone-surface p-4 sm:p-5">
          <div className="flex flex-wrap gap-2 border-b border-dashed border-fadezone-text/20 pb-4">
            {FILTER_TABS.map((tab) => {
              const count = stats[tab.key];
              const isActive = activeTab === tab.key;

              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`inline-flex items-center gap-2 border px-4 py-2 font-body text-xs font-bold uppercase tracking-[0.18em] transition-colors ${
                    isActive
                      ? "border-fadezone-accent bg-fadezone-accent text-fadezone-text"
                      : "border-fadezone-text/20 bg-fadezone-background text-fadezone-text/75 hover:border-fadezone-accent/60 hover:text-fadezone-text"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.5 text-[10px] ${
                      isActive
                        ? "bg-fadezone-background/30 text-fadezone-text"
                        : "bg-fadezone-surface text-fadezone-accent"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_260px]">
            <div>
              <label htmlFor="dispatch-search" className="sr-only">
                Search bookings
              </label>

              <input
                id="dispatch-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search customer name, FZ-XXXX ticket, or GCash ref..."
                className="w-full border border-fadezone-text/25 bg-fadezone-background px-4 py-2.5 font-body text-xs tracking-[0.12em] text-fadezone-text placeholder:text-fadezone-text/40 focus:border-fadezone-accent focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="chair-filter" className="sr-only">
                Filter by chair or barber
              </label>

              <select
                id="chair-filter"
                value={barberFilter}
                onChange={(e) => setBarberFilter(e.target.value)}
                className="w-full border border-fadezone-text/25 bg-fadezone-background px-4 py-2.5 font-body text-xs font-bold uppercase tracking-[0.15em] text-fadezone-text focus:border-fadezone-accent focus:outline-none"
              >
                {barberOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Booking Ticket Queue */}
        <div className="mt-6 space-y-5">
          {isLoadingBookings ? (
            <div className="border border-dashed border-fadezone-text/25 bg-fadezone-surface px-6 py-14 text-center">
              <p className="font-body text-xs font-bold uppercase tracking-[0.25em] text-fadezone-accent">
                Loading Booking Records...
              </p>
            </div>
          ) : bookingError ? (
            <div className="border border-dashed border-red-400/40 bg-fadezone-surface px-6 py-14 text-center">
              <p className="font-body text-xs font-bold uppercase tracking-[0.25em] text-red-400">
                Unable to Load Booking Records
              </p>
              <p className="mt-2 font-body text-xs text-fadezone-text/60">
                {bookingError}
              </p>
            </div>
          ) : filteredBookings.length > 0 ? (
            filteredBookings.map((booking) => (
              <BookingCard
                key={booking.id}
                booking={booking}
                onApprove={handleApprove}
                onReject={handleReject}
                onStart={handleStart}
                onComplete={handleComplete}
                onInspectReceipt={(item) => setSelectedReceiptBooking(item)}
              />
            ))
          ) : (
            <div className="border border-dashed border-fadezone-text/25 bg-fadezone-surface px-6 py-14 text-center">
              <p className="font-body text-xs font-bold uppercase tracking-[0.25em] text-fadezone-accent">
                No Dispatch Records Found
              </p>
              <p className="mt-2 font-body text-xs uppercase tracking-[0.16em] text-fadezone-text/60">
                Try switching status tabs or clearing your search/chair filter.
              </p>
            </div>
          )}
        </div>
      </Container>

      {/* Full-Size GCash Receipt Lightbox */}
      <ReceiptModal
        booking={selectedReceiptBooking}
        onClose={() => setSelectedReceiptBooking(null)}
        onApprove={handleApprove}
        onReject={handleReject}
        onStart={handleStart}
        onComplete={handleComplete}
      />

      {rejectionBookingId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="rejection-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-fadezone-background/85 p-4 backdrop-blur-xs"
        >
          <form
            onSubmit={submitRejection}
            className="w-full max-w-lg border border-red-500/60 bg-fadezone-surface p-6 text-fadezone-text sm:p-8"
          >
            <p className="font-body text-[10px] font-bold uppercase tracking-[0.25em] text-red-300">
              Booking Rejection • {rejectionBookingId}
            </p>
            <h2
              id="rejection-dialog-title"
              className="mt-2 font-heading text-2xl uppercase tracking-wide"
            >
              Confirm Rejection
            </h2>
            <label
              htmlFor="rejection-reason"
              className="mt-5 block font-body text-xs font-bold uppercase tracking-[0.18em] text-fadezone-text/80"
            >
              Reason for rejection
            </label>
            <textarea
              id="rejection-reason"
              value={rejectionReason}
              onChange={(event) => {
                setRejectionReason(event.target.value);
                setRejectionError("");
              }}
              maxLength={2000}
              required
              autoFocus
              rows={4}
              className="mt-2 w-full resize-y border border-fadezone-text/25 bg-fadezone-background px-3 py-2 font-body text-sm leading-6 text-fadezone-text focus:border-red-400 focus:outline-none"
            />
            <p className="mt-1 text-right font-body text-[10px] text-fadezone-text/50">
              {rejectionReason.length}/2000
            </p>

            {rejectionError && (
              <p
                role="alert"
                className="mt-3 border border-red-400/40 bg-red-950/30 p-3 font-body text-xs leading-5 text-red-200"
              >
                {rejectionError}
              </p>
            )}

            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={closeRejectionDialog}
                disabled={isSubmittingRejection}
                className="border border-fadezone-text/30 px-4 py-2.5 font-body text-xs font-bold uppercase tracking-[0.16em] text-fadezone-text/80 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmittingRejection}
                className="border border-red-500/60 bg-red-950/40 px-4 py-2.5 font-body text-xs font-bold uppercase tracking-[0.16em] text-red-200 transition-colors hover:bg-red-900/60 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmittingRejection ? "Rejecting..." : "Reject Booking"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
