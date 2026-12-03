const ALLOWED_ORIGINS = new Set(["https://rbxcondos.xyz", "https://www.rbxcondos.xyz"]);
const cors = origin => ({
  "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : "https://rbxcondos.xyz",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Vary": "Origin"
});
const clean = (v, max = 1000) => String(v ?? "").trim().slice(0, max);
export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = cors(origin);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (!ALLOWED_ORIGINS.has(origin)) return Response.json({ error: "Forbidden origin" }, { status: 403, headers });
    if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405, headers });
    if (!env.STAFF_WEBHOOK_URL) return Response.json({ error: "The application service is not configured." }, { status: 503, headers });
    try {
      const data = await request.json();
      if (clean(data.website, 200)) return Response.json({ ok: true }, { headers }); // honeypot
      const fields = {
        "Roblox username": clean(data.robloxUsername, 40),
        "Roblox profile": clean(data.robloxProfile, 200),
        "Discord username": clean(data.discordUsername, 80),
        "Age range": clean(data.ageRange, 30),
        "Timezone": clean(data.timezone, 80),
        "Hours per week": clean(data.hours, 40),
        "Availability": clean(data.availability, 500),
        "Previous experience": clean(data.experience, 1500),
        "Skills": clean(data.skills, 300),
        "Moderation approach": clean(data.moderation, 1500),
        "Scenario: harassment": clean(data.scenarioHarassment, 1000),
        "Scenario: exploiting": clean(data.scenarioExploiting, 1000),
        "Why should we choose you?": clean(data.whyYou, 1500),
        "Additional information": clean(data.additional, 1000)
      };
      const required = ["Roblox username", "Discord username", "Age range", "Timezone", "Hours per week", "Availability", "Moderation approach", "Scenario: harassment", "Scenario: exploiting", "Why should we choose you?"];
      if (required.some(k => !fields[k])) return Response.json({ error: "Please complete all required fields." }, { status: 400, headers });
      const embed = {
        title: "New Staff Application",
        color: 0xff5b9d,
        description: "A new RBXCONDOS staff application has been submitted.",
        fields: Object.entries(fields).filter(([, value]) => value).map(([name, value]) => ({ name, value: value.slice(0, 1024), inline: false })),
        footer: { text: "RBXCONDOS Staff Applications" },
        timestamp: new Date().toISOString()
      };
      const discord = await fetch(env.STAFF_WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "RBXCONDOS Applications", embeds: [embed] })
      });
      if (!discord.ok) return Response.json({ error: "Discord could not receive the application. Please try again later." }, { status: 502, headers });
      return Response.json({ ok: true }, { headers });
    } catch {
      return Response.json({ error: "Invalid request. Please try again." }, { status: 400, headers });
    }
  }
};