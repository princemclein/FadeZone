import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import Container from "../components/Container";

const API_URL = import.meta.env.VITE_API_URL;
const POLL_INTERVAL = 45_000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const STATUS_LABELS = {
  pending: "Pending Approval",
  approved: "Approved",
  rejected: "Rejected",
  in_progress: "In Progress",
  completed: "Completed",
};
const STATUS_BADGE_CLASSES = {
  approved: "border-emerald-500/60 bg-emerald-950/40 text-emerald-300",
  rejected: "border-red-500/60 bg-red-950/40 text-red-300",
};

function formatBookingDate(date) {
  const [year, month, day] = date.split("-").map(Number);

  return new Date(year, month - 1, day).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function BookingTracking() {
  const { token } = useParams();
  const hasValidToken = TOKEN_PATTERN.test(token || "");
  const [booking, setBooking] = useState(null);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;
    let shouldContinuePolling = true;
    let pollTimeout;
    let controller;

    async function fetchBookingStatus() {
      controller = new AbortController();

      try {
        const response = await fetch(`${API_URL}/bookings/tracking`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
          cache: "no-store",
          signal: controller.signal,
        });
        const result = await response.json();

        if (!isMounted) return;

        if (response.status === 404) {
          shouldContinuePolling = false;
          setBooking(null);
          setError("This tracking link is invalid or unavailable.");
          return;
        }

        if (!response.ok || !result.success) {
          setError(result.message || "Unable to load booking status.");
          return;
        }

        setBooking(result.data);
        setError("");
      } catch (requestError) {
        if (isMounted && requestError.name !== "AbortError") {
          setError("Unable to load booking status. Please try again later.");
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);

          if (shouldContinuePolling) {
            pollTimeout = setTimeout(fetchBookingStatus, POLL_INTERVAL);
          }
        }
      }
    }

    if (hasValidToken) {
      fetchBookingStatus();
    }

    return () => {
      isMounted = false;
      clearTimeout(pollTimeout);
      controller?.abort();
    };
  }, [hasValidToken, token]);

  const statusLabel = booking
    ? STATUS_LABELS[booking.status] || "Status unavailable"
    : "";

  return (
    <main className="min-h-screen border-t border-fadezone-accent/30 bg-fadezone-texture py-14 text-fadezone-text sm:py-20">
      <Container>
        <div className="mx-auto max-w-2xl">
          <div className="border border-fadezone-accent bg-fadezone-surface p-6 sm:p-10">
            <p className="font-body text-[11px] font-bold uppercase tracking-[0.25em] text-fadezone-accent">
              FadeZone • Booking Tracker
            </p>
            <h1 className="mt-3 font-heading text-3xl uppercase tracking-wide sm:text-4xl">
              Booking Status
            </h1>

            {!hasValidToken ? (
              <p
                role="alert"
                className="mt-6 border border-red-400/40 bg-red-950/30 p-4 font-body text-sm leading-6 text-red-200"
              >
                This tracking link is invalid or unavailable.
              </p>
            ) : isLoading && !booking ? (
              <p role="status" className="mt-6 font-body text-sm text-fadezone-text/70">
                Loading your booking status...
              </p>
            ) : error && !booking ? (
              <p
                role="alert"
                className="mt-6 border border-red-400/40 bg-red-950/30 p-4 font-body text-sm leading-6 text-red-200"
              >
                {error}
              </p>
            ) : booking ? (
              <>
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-b border-dashed border-fadezone-text/25 pb-5">
                  <span
                    className={`border px-3 py-1 font-body text-xs font-bold uppercase tracking-[0.18em] ${
                      STATUS_BADGE_CLASSES[booking.status] ||
                      "border-fadezone-accent/50 bg-fadezone-background text-fadezone-accent"
                    }`}
                  >
                    {statusLabel}
                  </span>
                  <span className="font-body text-xs font-bold uppercase tracking-[0.18em] text-fadezone-text/70">
                    Ticket #{booking.bookingCode}
                  </span>
                </div>

                <dl className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="border border-fadezone-text/15 bg-fadezone-background/60 p-4">
                    <dt className="font-body text-[10px] font-bold uppercase tracking-[0.2em] text-fadezone-text/60">
                      Customer
                    </dt>
                    <dd className="mt-2 font-heading text-lg uppercase">
                      {booking.customerName}
                    </dd>
                  </div>
                  <div className="border border-fadezone-text/15 bg-fadezone-background/60 p-4">
                    <dt className="font-body text-[10px] font-bold uppercase tracking-[0.2em] text-fadezone-text/60">
                      Barber
                    </dt>
                    <dd className="mt-2 font-heading text-lg uppercase">
                      {booking.barberName || "Assigned Barber"}
                    </dd>
                  </div>
                  <div className="border border-fadezone-text/15 bg-fadezone-background/60 p-4">
                    <dt className="font-body text-[10px] font-bold uppercase tracking-[0.2em] text-fadezone-text/60">
                      Date &amp; Time
                    </dt>
                    <dd className="mt-2 font-body text-sm font-bold text-fadezone-accent">
                      {formatBookingDate(booking.bookingDate)} •{" "}
                      {booking.bookingTime.slice(0, 5)}
                    </dd>
                  </div>
                </dl>

                {booking.status === "rejected" && booking.rejectionReason && (
                  <div className="mt-5 border border-red-400/40 bg-red-950/20 p-4">
                    <p className="font-body text-[10px] font-bold uppercase tracking-[0.2em] text-red-200">
                      Rejection Reason
                    </p>
                    <p className="mt-2 whitespace-pre-wrap font-body text-sm leading-6 text-fadezone-text/80">
                      {booking.rejectionReason}
                    </p>
                  </div>
                )}

                {error && (
                  <p
                    role="status"
                    className="mt-5 border border-amber-400/40 bg-amber-500/10 p-4 font-body text-xs leading-6 text-amber-100"
                  >
                    {error} Showing the last loaded status; we’ll retry
                    automatically.
                  </p>
                )}

                <p className="mt-6 border-t border-dashed border-fadezone-text/20 pt-4 font-body text-xs leading-6 text-fadezone-text/60">
                  This page refreshes its status about every 45 seconds. Keep
                  this private link to check again later.
                </p>
              </>
            ) : null}
          </div>
        </div>
      </Container>
    </main>
  );
}
