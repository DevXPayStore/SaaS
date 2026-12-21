const el = (id) => document.getElementById(id);
const labels = {
  bootstrap: "تهيئة المنصة",
  login: "دخول",
  logout: "خروج",
  create: "إنشاء",
  activate: "تفعيل",
  suspend: "تعليق",
};
function row(parent, ...values) {
  const article = document.createElement("article");
  values.forEach((value, i) => {
    const field = document.createElement(i ? "span" : "strong");
    field.textContent = value;
    article.append(field);
  });
  el(parent).append(article);
  return article;
}
function render({ stores, events }) {
  el("stores").replaceChildren();
  el("events").replaceChildren();
  el("counts").textContent =
    "إجمالي المتاجر " +
    stores.length +
    " • النشطة " +
    stores.filter((s) => s.status === "active").length;
  for (const s of stores) {
    const active = s.status === "active";
    const article = row("stores", s.name, s.slug, active ? "نشط" : "معلّق");
    if (s.is_primary) {
      article.append("المتجر الرئيسي");
      continue;
    }
    const action = active ? "suspend" : "activate";
    const button = document.createElement("button");
    button.textContent = labels[action];
    if (active) button.className = "warn";
    button.onclick = () => {
      if (confirm(labels[action] + " متجر " + s.slug + "؟"))
        run(action, { slug: s.slug });
    };
    article.append(button);
  }
  for (const e of events)
    row(
      "events",
      labels[e.action],
      e.slug || "",
      e.username,
      new Date(e.happened_at).toLocaleString("ar"),
    );
}
async function run(action, data = {}, form) {
  el("notice").textContent = "";
  try {
    const response = await fetch(
      action === "login" ? "/api/login" : "/api/manage",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...data }),
      },
    );
    if (response.status === 401 || (response.ok && action === "logout")) {
      el("panel").hidden = el("exit").hidden = true;
      el("login").hidden = false;
      el("create").reset();
      if (action === "login")
        el("notice").textContent = "تحقق من بيانات الدخول";
      return;
    }
    if (!response.ok)
      throw Error(
        response.status === 409
          ? "المعرّف مستخدم أو الإجراء غير متاح"
          : response.status === 429
            ? "انتظر دقيقة قبل المحاولة"
            : "تعذر تنفيذ العملية. تحقق من البيانات.",
      );
    form?.reset();
    if (action !== "overview") return run("overview");
    render(await response.json());
    el("panel").hidden = el("exit").hidden = false;
    el("login").hidden = true;
  } catch (error) {
    el("notice").textContent = error.message;
  }
}
for (const id of ["login", "create"])
  el(id).onsubmit = (event) => {
    event.preventDefault();
    run(id, Object.fromEntries(new FormData(event.target)), event.target);
  };
el("exit").onclick = () => run("logout");
run("overview");
