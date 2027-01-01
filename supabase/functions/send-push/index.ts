import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import { sendWebPush } from "../_shared/webPush.ts";
import {
  evaluateDuePushNotifications,
  getLocalClockParts,
  normalizeTimezone,
} from "../../../src/domain/pushSchedule.js";

function getServiceKey(): string {
  const direct = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (direct) return direct;
  const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (secretKeysRaw) {
    try {
      const parsed = JSON.parse(secretKeysRaw);
      if (parsed?.default) return parsed.default;
    } catch {
      // ignore parse failure
    }
  }
  throw new Error("Missing service role key");
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const adminClient = createClient(supabaseUrl, getServiceKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Strict scheduler-only verification using pg_cron + Vault secret
  const providedSecret = req.headers.get("x-cron-secret") || "";
  const { data: verified, error: verifyErr } = await adminClient.rpc(
    "verify_push_cron_secret",
    { p_secret: providedSecret }
  );

  if (verifyErr || !verified) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const vapidPublicKey = (Deno.env.get("VAPID_PUBLIC_KEY") || "").trim();
  const vapidPrivateKey = (Deno.env.get("VAPID_PRIVATE_KEY") || "").trim();
  const vapidSubject = (Deno.env.get("VAPID_SUBJECT") || "mailto:admin@khatwa.app").trim();

  if (!vapidPublicKey || !vapidPrivateKey) {
    return new Response(
      JSON.stringify({ ok: false, error: "VAPID secrets not configured" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }

  const nowMs = Date.now();
  const sixtyMinutesAgoIso = new Date(nowMs - 65 * 60 * 1000).toISOString();

  const { data: prefsList, error: prefsErr } = await adminClient
    .from("push_preferences")
    .select("*")
    .eq("enabled", true);

  if (prefsErr) {
    return new Response(JSON.stringify({ error: prefsErr.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (!prefsList || prefsList.length === 0) {
    return new Response(JSON.stringify({ ok: true, checkedUsers: 0, sent: 0, expiredRemoved: 0 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  const userIds = prefsList.map((p: { user_id: string }) => p.user_id);

  const [subsRes, recentRes, logsRes] = await Promise.all([
    adminClient
      .from("push_subscriptions")
      .select("id, user_id, endpoint, p256dh, auth")
      .in("user_id", userIds)
      .eq("is_active", true),
    adminClient
      .from("events")
      .select("user_id, created_at")
      .in("user_id", userIds)
      .is("deleted_at", null)
      .gte("created_at", sixtyMinutesAgoIso),
    adminClient
      .from("push_delivery_logs")
      .select("user_id, notification_type, period_key")
      .in("user_id", userIds),
  ]);

  const subsByUser = new Map<string, Array<{ id: string; endpoint: string; p256dh: string; auth: string }>>();
  for (const sub of subsRes.data || []) {
    if (!subsByUser.has(sub.user_id)) subsByUser.set(sub.user_id, []);
    subsByUser.get(sub.user_id)!.push(sub);
  }

  const recentByUser = new Map<string, string[]>();
  for (const row of recentRes.data || []) {
    if (!recentByUser.has(row.user_id)) recentByUser.set(row.user_id, []);
    recentByUser.get(row.user_id)!.push(row.created_at);
  }

  const logsByUser = new Map<string, Set<string>>();
  for (const log of logsRes.data || []) {
    if (!logsByUser.has(log.user_id)) logsByUser.set(log.user_id, new Set());
    logsByUser.get(log.user_id)!.add(`${log.notification_type}:${log.period_key}`);
  }

  let sentCount = 0;
  let expiredRemoved = 0;
  const expiredSubIds: string[] = [];

  for (const prefs of prefsList) {
    const userSubs = subsByUser.get(prefs.user_id) || [];
    if (userSubs.length === 0) continue;

    const tz = normalizeTimezone(prefs.timezone);
    const clock = getLocalClockParts(nowMs, tz);

    let prevMonthHasEvents = false;
    if (prefs.recap_enabled && clock.day === 1) {
      const { data: prevEvt } = await adminClient
        .from("events")
        .select("id")
        .eq("user_id", prefs.user_id)
        .is("deleted_at", null)
        .gte("date_key", clock.prevMonthStartKey)
        .lte("date_key", clock.prevMonthEndKey)
        .limit(1);
      prevMonthHasEvents = Boolean(prevEvt && prevEvt.length > 0);
    }

    const dueList = evaluateDuePushNotifications({
      prefs,
      nowMs,
      recentCreatedAtIsoList: recentByUser.get(prefs.user_id) || [],
      prevMonthHasEvents,
      deliveredSet: logsByUser.get(prefs.user_id) || new Set(),
    });

    for (const item of dueList) {
      // Atomic deduplication check
      const { error: logErr } = await adminClient
        .from("push_delivery_logs")
        .insert({
          user_id: prefs.user_id,
          notification_type: item.type,
          period_key: item.periodKey,
        });

      if (logErr) {
        // Unique conflict -> already sent for this period
        continue;
      }

      // Payload intentionally contains zero event text/content
      const payload = {
        title: item.title,
        body: item.body,
        action: item.action,
        type: item.type,
        monthKey: item.monthKey || null,
        targetUserId: prefs.user_id,
        tag: `khatwa-${item.type}-${item.periodKey}`,
      };

      let anyDelivered = false;
      for (const sub of userSubs) {
        try {
          const res = await sendWebPush({
            subscription: sub,
            payload,
            vapidPublicKey,
            vapidPrivateKey,
            vapidSubject,
          });
          if (res.ok) {
            anyDelivered = true;
            sentCount += 1;
          } else if (res.expired) {
            expiredSubIds.push(sub.id);
          }
        } catch {
          // ignore transient network failure for individual endpoint
        }
      }

      if (!anyDelivered) {
        await adminClient
          .from("push_delivery_logs")
          .delete()
          .eq("user_id", prefs.user_id)
          .eq("notification_type", item.type)
          .eq("period_key", item.periodKey);
      }
    }
  }

  if (expiredSubIds.length > 0) {
    const uniqueIds = Array.from(new Set(expiredSubIds));
    await adminClient.from("push_subscriptions").delete().in("id", uniqueIds);
    expiredRemoved = uniqueIds.length;
  }

  return new Response(
    JSON.stringify({
      ok: true,
      checkedUsers: prefsList.length,
      sent: sentCount,
      expiredRemoved,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
});
