const path = require('path');
const express = require('express');
const OS = require('os');
const bodyParser = require('body-parser');
const mongoose = require("mongoose");
const app = express();
const cors = require('cors')


app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, '/')));
app.use(cors())

// ---- Metrics -------------------------------------------------------------
//
// A Prometheus text-format /metrics endpoint, written by hand instead of with
// prom-client. The exposition format is one # HELP line, one # TYPE line and
// then one line per series, and this app has five numbers worth exposing, so
// the dependency and the lockfile churn it brings buy nothing here.
//
// The label is the route pattern Express matched, not the raw URL. Labelling by
// path is the classic way to melt a Prometheus: every unknown URL becomes a new
// series that never goes away. A request that matched no route is counted as
// "unmatched" instead.
const metrics = {
    requests: new Map(),  // "method|route|status" -> count
    durations: new Map()  // "method|route" -> { count, seconds }
};

// res.on('finish') fires after the response has been handed to the socket, so
// the status code and the matched route are both final by then.
app.use(function measureRequests(req, res, next) {
    const started = process.hrtime.bigint();
    res.on('finish', function () {
        const route = (req.route && req.route.path) || 'unmatched';
        const seconds = Number(process.hrtime.bigint() - started) / 1e9;

        const requestKey = `${req.method}|${route}|${res.statusCode}`;
        metrics.requests.set(requestKey, (metrics.requests.get(requestKey) || 0) + 1);

        const durationKey = `${req.method}|${route}`;
        const entry = metrics.durations.get(durationKey) || { count: 0, seconds: 0 };
        metrics.durations.set(durationKey, {
            count: entry.count + 1,
            seconds: entry.seconds + seconds
        });
    });
    next();
});

// A label value is quoted, so a backslash, a double quote or a newline in one
// has to be escaped. Today every value is a literal from this file, but the
// function exists so a future label cannot break the exposition format.
function escapeLabel(value) {
    return String(value)
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n');
}

function renderMetrics() {
    const lines = [];
    const add = (line) => lines.push(line);

    add('# HELP solar_system_http_requests_total Requests the app has answered, by method, route and status.');
    add('# TYPE solar_system_http_requests_total counter');
    for (const [key, count] of metrics.requests) {
        const [method, route, status] = key.split('|');
        add(`solar_system_http_requests_total{method="${escapeLabel(method)}",route="${escapeLabel(route)}",status="${escapeLabel(status)}"} ${count}`);
    }

    add('# HELP solar_system_http_request_duration_seconds Time spent answering requests.');
    add('# TYPE solar_system_http_request_duration_seconds summary');
    for (const [key, entry] of metrics.durations) {
        const [method, route] = key.split('|');
        const labels = `method="${escapeLabel(method)}",route="${escapeLabel(route)}"`;
        add(`solar_system_http_request_duration_seconds_sum{${labels}} ${entry.seconds.toFixed(6)}`);
        add(`solar_system_http_request_duration_seconds_count{${labels}} ${entry.count}`);
    }

    // The same condition /ready uses, exported as a number: 1 when mongoose
    // holds a live connection. Prometheus can alert on a gauge; it cannot alert
    // on an HTTP status code it never sees.
    add('# HELP solar_system_mongo_ready 1 when mongoose holds a live connection to MongoDB, 0 otherwise.');
    add('# TYPE solar_system_mongo_ready gauge');
    add(`solar_system_mongo_ready ${mongoose.connection.readyState === 1 ? 1 : 0}`);

    add('# HELP solar_system_uptime_seconds Seconds since this process started.');
    add('# TYPE solar_system_uptime_seconds gauge');
    add(`solar_system_uptime_seconds ${process.uptime().toFixed(3)}`);

    add('# HELP solar_system_process_resident_memory_bytes Resident set size of the Node process.');
    add('# TYPE solar_system_process_resident_memory_bytes gauge');
    add(`solar_system_process_resident_memory_bytes ${process.memoryUsage().rss}`);

    return lines.join('\n') + '\n';
}

mongoose.connect(process.env.MONGO_URI, {
    user: process.env.MONGO_USERNAME,
    pass: process.env.MONGO_PASSWORD,
    useNewUrlParser: true,
    useUnifiedTopology: true
}, function(err) {
    if (err) {
        console.log("error!! " + err)
    } else {
      //  console.log("MongoDB Connection Successful")
    }
})

var Schema = mongoose.Schema;

var dataSchema = new Schema({
    name: String,
    id: Number,
    description: String,
    image: String,
    velocity: String,
    distance: String
});
var planetModel = mongoose.model('planets', dataSchema);



app.post('/planet',   function(req, res) {
   // console.log("Received Planet ID " + req.body.id)
    planetModel.findOne({
        id: req.body.id
    }, function(err, planetData) {
        if (err) {
            alert("Ooops, We only have 9 planets and a sun. Select a number from 0 - 9")
            res.send("Error in Planet Data")
        } else {
            res.send(planetData);
        }
    })
})

app.get('/',   async (req, res) => {
    res.sendFile(path.join(__dirname, '/', 'index.html'));
});


app.get('/os',   function(req, res) {
    res.setHeader('Content-Type', 'application/json');
    res.send({
        "os": OS.hostname(),
        "env": process.env.NODE_ENV
    });
})

// Liveness: process is up and able to respond to requests.
// This does NOT depend on the DB, since a DB outage should not
// cause the orchestrator to kill/restart a healthy process.
app.get('/live',   function(req, res) {
    res.setHeader('Content-Type', 'application/json');
    res.send({
        "status": "live"
    });
})

// Readiness: process is up AND the MongoDB connection is actually
// established. readyState 1 === connected.
// https://mongoosejs.com/docs/api/connection.html#Connection.prototype.readyState
app.get('/ready',   function(req, res) {
    res.setHeader('Content-Type', 'application/json');
    const isDbConnected = mongoose.connection.readyState === 1;
    res.status(isDbConnected ? 200 : 503).send({
        "status": isDbConnected ? "ready" : "not ready"
    });
})

// Metrics: what Prometheus scrapes. Text format, one response, no gzip: the
// body is small and the scraper would only have to undo the compression.
app.get('/metrics', function(req, res) {
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(renderMetrics());
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
    console.log("Server successfully running on port - " + PORT);
})


module.exports = app;
