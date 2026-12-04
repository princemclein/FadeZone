const assert = require("node:assert/strict");
const cookieParser = require("cookie-parser");
const express = require("express");
const jwt = require("jsonwebtoken");
const test = require("node:test");
const db = require("../config/db");
const barberRoutes = require("./barberRoutes");

test("barber management normalizes chairs and protects linked booking history", async () => {
  const originalQuery = db.query;
  const originalSecret = process.env.JWT_SECRET;
  const originalConsoleError = console.error;
  const loggedErrors = [];
  let duplicateChair = false;
  const existingBarbers = [
    { id: 1, chair_code: "CHAIR-01", is_active: true },
  ];
  let bookingReferences = [];
  let foreignKeyConflict = false;
  let insertParams;
  let updateParams;
  let deleteParams;
  let databaseCalls = 0;

  process.env.JWT_SECRET = "barber-management-test-secret";
  console.error = (...args) => loggedErrors.push(args.join(" "));
  db.query = async (query, params = []) => {
    databaseCalls += 1;

    if (query === "SELECT * FROM barbers WHERE is_active = TRUE") {
      return [[{ id: 1, is_active: true }], []];
    }

    if (query === "SELECT id, chair_code FROM barbers") {
      return [existingBarbers, []];
    }

    if (query.includes("INSERT INTO barbers")) {
      insertParams = params;
      existingBarbers.push({
        id: 2,
        chair_code: params[1],
        is_active: true,
      });
      return [{ insertId: 2 }, []];
    }

    if (query.includes("UPDATE barbers") && query.includes("SET full_name")) {
      if (duplicateChair) {
        const error = new Error("Duplicate chair code");
        error.code = "ER_DUP_ENTRY";
        throw error;
      }
      updateParams = params;
      return [{ affectedRows: 1 }, []];
    }

    if (query.includes("UPDATE barbers SET is_active = FALSE")) {
      return [{ affectedRows: 1 }, []];
    }

    if (query.includes("UPDATE barbers SET is_active = TRUE")) {
      return [{ affectedRows: 1 }, []];
    }

    if (query.includes("SELECT id FROM bookings WHERE barber_id = ? LIMIT 1")) {
      assert.doesNotMatch(query, /status/i);
      return [bookingReferences, []];
    }

    if (query === "DELETE FROM barbers WHERE id = ?") {
      deleteParams = params;
      if (foreignKeyConflict) {
        const error = new Error("Foreign key prevents deletion");
        error.code = "ER_ROW_IS_REFERENCED_2";
        error.errno = 1451;
        throw error;
      }
      return [{ affectedRows: 1 }, []];
    }

    throw new Error(`Unexpected query: ${query}`);
  };

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use("/api/barbers", barberRoutes);
  const server = app.listen(0, "127.0.0.1");

  try {
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });

    const url = `http://127.0.0.1:${server.address().port}/api/barbers`;
    const adminToken = jwt.sign(
      { role: "admin" },
      process.env.JWT_SECRET,
    );
    const customerToken = jwt.sign(
      { role: "customer" },
      process.env.JWT_SECRET,
    );
    const request = (method, endpoint, body, token = adminToken) =>
      fetch(`${url}${endpoint}`, {
        method,
        headers: {
          Connection: "close",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(token ? { Cookie: `fadezone_admin_token=${token}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

    let response = await request("DELETE", "/1/permanent", undefined, null);
    assert.equal(response.status, 401);
    assert.equal(databaseCalls, 0);

    response = await request(
      "DELETE",
      "/1/permanent",
      undefined,
      customerToken,
    );
    assert.equal(response.status, 403);
    assert.equal(databaseCalls, 0);

    response = await request("GET", "/", undefined, null);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).data, [
      { id: 1, is_active: true },
    ]);

    response = await request("POST", "/", {
      full_name: "  Alex Barber  ",
      chair_code: "untrusted",
      chair_label: "Chair 005",
      display_name: "untrusted",
    });
    assert.equal(response.status, 201);
    assert.deepEqual(insertParams, [
      "Alex Barber",
      "CHAIR-05",
      "Chair 05",
      "Alex Barber - Chair 05",
    ]);

    existingBarbers[0].is_active = false;
    response = await request("POST", "/", {
      full_name: "Another Barber",
      chair_label: "Chair 5",
    });
    assert.equal(response.status, 409);

    response = await request("POST", "/", {
      full_name: "Alex Barber",
      chair_label: "Chair 0",
    });
    assert.equal(response.status, 400);

    response = await request("PUT", "/1", {
      full_name: " ",
      chair_label: "Chair 06",
    });
    assert.equal(response.status, 400);

    response = await request("PUT", "/1", {
      full_name: "Updated Barber",
      chair_label: "0005",
    });
    assert.equal(response.status, 409);

    response = await request("PUT", "/1", {
      full_name: "Updated Barber",
      chair_label: "Chair 006",
    });
    assert.equal(response.status, 200);
    assert.deepEqual(updateParams, [
      "Updated Barber",
      "CHAIR-06",
      "Chair 06",
      "Updated Barber - Chair 06",
      "1",
    ]);

    duplicateChair = true;
    response = await request("PUT", "/1", {
      full_name: "Updated Barber",
      chair_label: "Chair 07",
    });
    assert.equal(response.status, 409);

    response = await request("DELETE", "/1");
    assert.equal(response.status, 200);
    response = await request("PATCH", "/1/activate");
    assert.equal(response.status, 200);

    bookingReferences = [{ id: 10 }];
    response = await request("DELETE", "/1/permanent");
    assert.equal(response.status, 409);
    assert.match((await response.json()).message, /booking history/i);
    assert.equal(deleteParams, undefined);

    bookingReferences = [];
    response = await request("DELETE", "/1/permanent");
    assert.equal(response.status, 200);
    assert.deepEqual(deleteParams, ["1"]);

    foreignKeyConflict = true;
    response = await request("DELETE", "/1/permanent");
    assert.equal(response.status, 409);
    assert.match(loggedErrors.join(" "), /Foreign key prevents deletion/);
  } finally {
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
