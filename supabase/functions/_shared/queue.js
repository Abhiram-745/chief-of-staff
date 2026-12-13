// pgmq supplies visibility timeouts. The SQL ticket also fences a slow worker
// after its lease. Mark before posting so an ambiguous delivery is never replayed.
export async function drain(rpc, lane, run, limit = 5) {
  const control = (operation, ticket = null) =>
    rpc("performance_queue", { lane_name: lane, operation, ticket });
  let count = 0;
  for (let n = 0; n < limit; n++) {
    const job = await control("claim");
    if (!job) break;
    if (job.skip) continue;
    const check = () => control("active", job.ticket);
    let sending = false;
    const begin = async () => {
      if (!sending) sending = await control("sending", job.ticket);
      if (!sending || !(await check())) throw Error("Work withdrawn");
    };
    let result;
    try {
      result =
        (await run(job, { check, begin })) === false ? "cancelled" : "done";
    } catch {
      result = sending ? "unknown" : "retry";
      console.warn("Private job deferred", lane, result);
    }
    await control(result, job.ticket);
    count++;
  }
  return count;
}
