// Fictional records only. Simulate the authenticated PostgREST role for each
// manager, and reset to the local migration owner only for scheduler ticks.
export const prep = {
  zone: "UTC",
  confirmed: true,
  revision: 1,
  commitment: "Get the final copy to Maya",
  question: "Is review still blocked?",
};
export const approval = {
  zone: "UTC",
  confirmed: true,
  revision: 1,
  time: "14:00",
};
export const briefAt = "2042-05-04T09:30:00Z";
export const reminderAt = "2042-05-05T14:00:00Z";
export const snapshot = {
  people: [
    {
      id: 0,
      name: "Maya Chen",
      role: "Designer",
      update: "Private unselected observation",
    },
  ],
  meetings: [
    { id: "next", person: 0, date: "2042-05-04", start: "10:00", minutes: 30 },
    {
      id: "last",
      person: 0,
      date: "2042-05-01",
      start: "10:00",
      minutes: 30,
      finished: true,
      brief: "Private opening",
      notes: "Private unselected notes",
      owner: "Me",
      agreement: "Get the final copy to Maya",
      dateAgreed: "2042-05-05",
    },
  ],
  tasks: [
    {
      id: "task",
      person: 0,
      meetingId: "last",
      text: "Get the final copy to Maya",
      date: "2042-05-05",
      owner: "Me",
    },
  ],
};
export async function fixtureInbox(db) {
  const users = (await db.query("select id from auth.users order by email"))
    .rows;
  const one = async (sql, ...params) =>
    (await db.query(sql, params)).rows[0].result;
  const login = async (index) => {
    await db.exec("reset role; set role authenticated");
    await one(
      "select set_config('request.jwt.claim.sub',$1,false) result",
      users[index].id,
    );
  };
  const create = async () =>
    one("select join_company('Morgan','Fixture') result");
  const save = (target, payload = snapshot, revision = 0) =>
    one("select save_dashboard($1,$2,$3) result", target, revision, payload);
  const rows = (target) => one("select coach_inbox($1) result", target);
  const command = (target, kind, source, operation, details = {}) =>
    one(
      "select coach_command($1,$2,$3,$4,$5) result",
      target,
      kind,
      source,
      operation,
      details,
    );
  const tick = async (when) => {
    await db.exec("reset role");
    try {
      return await one("select chief_private.deliver_coach($1) result", when);
    } finally {
      await db.exec("set role authenticated");
    }
  };
  await login(0);
  const company = await create();
  await save(company);
  return { company, users, login, create, save, rows, command, tick, one };
}
