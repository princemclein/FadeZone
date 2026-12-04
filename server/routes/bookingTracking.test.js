const assert = require("node:assert/strict");
const cookieParser = require("cookie-parser");
const express = require("express");
const fs = require("node:fs/promises");
const jwt = require("jsonwebtoken");
const path = require("node:path");
const test = require("node:test");
const db = require("../config/db");
const {
  generateTrackingToken,
  hashTrackingToken,
} = require("../utils/bookingTrackingToken");
const bookingRoutes = require("./bookingRoutes");

test("tracking endpoint returns only safe booking fields and never caches", async () => {
  const originalExecute = db.execute;
  const originalQuery = db.query;
  const originalSecret = process.env.JWT_SECRET;
  const originalConsoleError = console.error;
  const token = generateTrackingToken();
  const tokenHash = hashTrackingToken(token);
  const loggedErrors = [];
  let booking = {
    booking_code: "FZ-1234",
    barber_name: "MELBEN JAY - CHAIR 01",
    booking_date: "2099-05-01",
    booking_time: "14:00:00",
    status: "pending",
    rejection_reason: null,
    customer_name: "Customer Name",
    customer_mobile: "09171234567",
    gcash_reference: "private-reference",
    receipt_path: "private-receipt-path",
    admin_notes: "private-admin-note",
    tracking_token_hash: tokenHash,
  };
  let databaseError = false;

  process.env.JWT_SECRET = "booking-tracking-test-secret";
  console.error = (...args) => loggedErrors.push(args.join(" "));

  db.execute = async (query, params) => {
    assert.match(query, /WHERE b\.tracking_token_hash = \?/);
    assert.doesNotMatch(
      query,
      /customer_mobile|gcash_reference|receipt_path|admin_notes|tracking_token_hash\s*,/i,
    );
    assert.notEqual(params[0], token);

    if (databaseError) throw new Error("Database unavailable");
    return [params[0] === tokenHash && booking ? [booking] : [], []];
  };
  db.query = async () => [
    [
      {
        booking_code: "FZ-1234",
        tracking_token_hash: tokenHash,
      },
    ],
    [],
  ];

  const app = express();
  app.use(cookieParser());
  app.use("/api/bookings", bookingRoutes);
  const server = app.listen(0, "127.0.0.1");

  try {
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });

    const url = `http://127.0.0.1:${server.address().port}/api/bookings`;
    const request = (path, headers = {}) =>
      fetch(`${url}${path}`, {
        headers: { Connection: "close", ...headers },
      });

    let response = await request("/tracking", {
      Authorization: `Bearer ${token}`,
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("vary"), "Authorization");
    assert.equal(new URL(response.url).search, "");
    assert.equal(response.url.includes(token), false);

    let result = await response.json();
    assert.deepEqual(Object.keys(result.data).sort(), [
      "barberName",
      "bookingCode",
      "bookingDate",
      "bookingTime",
      "rejectionReason",
      "status",
    ]);
    assert.equal(result.data.status, "pending");
    assert.equal(result.data.rejectionReason, null);

    booking = { ...booking, status: "rejected", rejection_reason: "Receipt unclear." };
    response = await request("/tracking", {
      Authorization: `Bearer ${token}`,
    });
    result = await response.json();
    assert.equal(result.data.status, "rejected");
    assert.equal(result.data.rejectionReason, "Receipt unclear.");

    response = await request("/tracking", {
      Authorization: `Bearer ${generateTrackingToken()}`,
    });
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store");

    response = await request("/tracking");
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store");

    databaseError = true;
    response = await request("/tracking", {
      Authorization: `Bearer ${token}`,
    });
    assert.equal(response.status, 500);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal((await response.text()).includes(token), false);
    assert.equal(loggedErrors.join(" ").includes(token), false);

    response = await request("/all");
    assert.equal(response.status, 401);

    databaseError = false;
    const adminToken = jwt.sign(
      { role: "admin" },
      process.env.JWT_SECRET,
    );
    response = await request("/all", {
      Cookie: `fadezone_admin_token=${adminToken}`,
    });
    assert.equal(response.status, 200);
    result = await response.json();
    assert.equal(
      Object.hasOwn(result.data[0], "tracking_token_hash"),
      false,
    );
  } finally {
    db.execute = originalExecute;
    db.query = originalQuery;
    console.error = originalConsoleError;

    if (originalSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalSecret;
    }

    await new Promise((resolve) => server.close(resolve));
  }
});

test("booking creation stores only the tracking token hash and returns its link", async () => {
  const originalGetConnection = db.getConnection;
  const originalClientUrl = process.env.CLIENT_URL;
  let insertedValues;
  let receiptPath;
  const connection = {
    beginTransaction: async () => {},
    execute: async (query, params) => {
      if (query.includes("FROM barbers")) return [[{ id: 1 }], []];
      if (query.includes("FROM bookings")) return [[], []];
      if (query.includes("INSERT INTO bookings")) {
        insertedValues = params;
        receiptPath = params[14];
        return [{ insertId: 1 }, []];
      }

      throw new Error(`Unexpected query: ${query}`);
    },
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  };

  db.getConnection = async () => connection;
  process.env.CLIENT_URL = "https://fadezone.example/";

  const app = express();
  app.use(cookieParser());
  app.use("/api/bookings", bookingRoutes);
  const server = app.listen(0, "127.0.0.1");

  try {
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });

    const formData = new FormData();
    formData.append("fullName", "Customer Name");
    formData.append("phone", "09171234567");
    formData.append("haircutStyle", "Mid Fade");
    formData.append("barberId", "1");
    formData.append("date", "2099-05-01");
    formData.append("timeSlot", "02:00 PM");
    formData.append(
      "receipt",
      new Blob(
        [
          Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=",
            "base64",
          ),
        ],
        { type: "image/png" },
      ),
      "receipt.png",
    );

    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/bookings`,
      {
        method: "POST",
        body: formData,
        headers: { Connection: "close" },
      },
    );

    assert.equal(response.status, 201);
    const result = await response.json();
    assert.match(
      result.data.trackingUrl,
      /^https:\/\/fadezone\.example\/#\/booking-tracking\/[A-Za-z0-9_-]{43}$/,
    );
    assert.equal(Object.hasOwn(result.data, "trackingToken"), false);

    const token = result.data.trackingUrl.split("/").pop();
    const tokenHash = hashTrackingToken(token);
    assert.match(insertedValues[16], /^[a-f0-9]{64}$/);
    assert.equal(insertedValues[16], tokenHash);
    assert.equal(JSON.stringify(insertedValues).includes(token), false);
  } finally {
    db.getConnection = originalGetConnection;

    if (originalClientUrl === undefined) {
      delete process.env.CLIENT_URL;
    } else {
      process.env.CLIENT_URL = originalClientUrl;
    }

    if (receiptPath) {
      await fs.unlink(
        path.join(
          __dirname,
          "..",
          ...receiptPath.split("/"),
        ),
      ).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
    }

    await new Promise((resolve) => server.close(resolve));
  }
});
