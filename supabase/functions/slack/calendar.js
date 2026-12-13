import { uuid } from "../_shared/pilot.js";
import { changed, loading } from "./views.js";

const text = (t) => ({ type: "plain_text", text: t, emoji: false });
const callback = "confirm_calendar";
export const calendarAction = (p) =>
  p.actions?.[0]?.action_id === "calendar_review" ||
  p.view?.callback_id === callback;
async function open(s, p) {
  const batch = p.actions[0].value;
  if (!uuid.test(batch)) return;
  const opened = await s.call("views.open", {
    trigger_id: p.trigger_id,
    view: loading(),
  });
  if (!opened?.view?.id) return;
  const rows = await s.calendar(batch);
  const view = rows?.length
    ? {
        type: "modal",
        title: text("Review 1:1s"),
        callback_id: callback,
        private_metadata: JSON.stringify({ batch, link: s.link }),
        close: text("Cancel"),
        submit: text("Confirm selected"),
        blocks: [
          {
            type: "section",
            text: text(
              "Are these your direct reports & 1:1s? Only selected meetings from the next four weeks will be added. No reminders are enabled.",
            ),
          },
          {
            type: "input",
            block_id: "candidates",
            label: text("Select confirmed relationships"),
            element: {
              type: "checkboxes",
              action_id: "reports",
              options: rows.map((row) => ({
                value: row.id,
                text: text(row.name.slice(0, 75)),
                description: text(
                  (
                    row.start.slice(0, 10) +
                    " · " +
                    row.count +
                    " dates · " +
                    row.email
                  ).slice(0, 75),
                ),
              })),
            },
          },
        ],
      }
    : changed();
  await s.call("views.update", { view_id: opened.view.id, view });
}
export async function reviewCalendar(s, p) {
  if (!s.link) return new Response("Forbidden", { status: 403 });
  if (p.type === "block_actions") {
    s.background(open(s, p));
    return new Response(null, { status: 200 });
  }
  let view = changed();
  try {
    const meta = JSON.parse(p.view.private_metadata);
    const ids = p.view.state.values.candidates.reports.selected_options.map(
      (x) => x.value,
    );
    if (
      meta.link === s.link &&
      uuid.test(meta.batch) &&
      ids.length > 0 &&
      ids.length <= 10 &&
      new Set(ids).size === ids.length &&
      ids.every((x) => uuid.test(x))
    ) {
      const saved = await s.calendar(meta.batch, ids);
      if (saved === ids.length)
        view = {
          type: "modal",
          title: text("1:1s added"),
          close: text("Done"),
          blocks: [
            {
              type: "section",
              text: text(
                "Your selected meetings are in People. Turn on private pre-meeting briefs in Flows whenever you’re ready.",
              ),
            },
          ],
        };
    }
  } catch {}
  return Response.json({ response_action: "update", view });
}
