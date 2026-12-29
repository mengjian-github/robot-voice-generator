// Server-only settlement of one logical job into shipsite_events. Never
// imported by a page, a client bundle or a route: nothing here is reachable
// from a browser (handleEvents rejects the reserved name "trial_task").
// Fields we have no reliable server evidence for stay null (free anonymous
// renders never reach this server; free-limit hits and continuous coverage
// are therefore not measurable under this policy yet).

export async function recordTrialTask(env, job) {
  if (!env?.DB || !env?.SHIPSITE_PROJECT_ID || !job?.stableJobId) return null;
  const projectId = env.SHIPSITE_PROJECT_ID;
  const key = JSON.stringify(["trial_task", projectId, job.stableJobId]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const id = "evs_" + hex.slice(0, 16);
  const props = {
    project_id: projectId,
    stable_job_id: job.stableJobId,
    access: job.access ?? null,
    outcome: job.outcome ?? null,
    cost_micros: typeof job.costMicros === "number" ? Math.round(job.costMicros) : null,
    allowance: job.allowance ?? null,
    hit: job.hit ?? null,
    covered_from: job.coveredFrom ?? null,
  };
  try {
    if (job.outcome === "ok") {
      // A retry that succeeds supersedes an earlier error row for the same job,
      // so exactly one settled row remains per logical job.
      await env.DB.prepare("DELETE FROM shipsite_events WHERE id=? AND json_extract(props,'$.outcome')='error'")
        .bind(id)
        .run();
    }
    await env.DB.prepare("INSERT OR IGNORE INTO shipsite_events (id, name, path, props, created_at) VALUES (?, 'trial_task', ?, ?, ?)")
      .bind(id, job.path ?? "/api/pay", JSON.stringify(props), job.createdAt ?? new Date().toISOString())
      .run();
    return id;
  } catch {
    // Settlement never blocks the payment flow.
    return null;
  }
}
