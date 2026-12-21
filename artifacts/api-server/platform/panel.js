const el = (id) => document.getElementById(id);
const labels = {
  plan: "حفظ باقة",
  renew: "دفعة اشتراك",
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
const states = {
  pending: "بانتظار الدفع",
  legacy: "دون اشتراك سابق",
  paid: "مدفوع",
  grace: "فترة سماح",
  expired: "منتهي",
  exempt: "معفى",
};
function billing(stores, plans, revenue, receipts) {
  const edit = el("plan"),
    renew = el("renew").elements;
  el("plans").replaceChildren();
  el("receipts").replaceChildren();
  renew.slug.replaceChildren(new Option("اختر المتجر", ""));
  renew.code.replaceChildren(new Option("اختر الباقة", ""));
  for (const s of stores)
    if (!s.is_primary)
      renew.slug.add(new Option(s.name + " • " + s.slug, s.slug));
  for (const p of plans) {
    const option = new Option(
      p.title + " • " + p.code + " • $" + p.price,
      p.code,
    );
    option.dataset.revision = p.revision;
    renew.code.add(option);
    const article = row(
      "plans",
      p.title,
      p.code,
      "$" + p.price,
      p.days + " يوم",
      p.grace + " أيام سماح",
      p.features,
    );
    const button = document.createElement("button");
    button.textContent = "تعديل";
    button.onclick = () => {
      el("editor").open = true;
      for (const input of edit.querySelectorAll("input"))
        input.value = p[input.name];
      edit.elements.code.readOnly = true;
      edit.dataset.revision = p.revision;
      edit.elements.title.focus();
    };
    article.append(button);
  }
  el("revenue").textContent = "إجمالي التحصيل بالدولار " + revenue;
  for (const r of receipts)
    row(
      "receipts",
      r.slug,
      r.plan_code,
      r.reference,
      "$" + r.amount,
      new Date(r.received_at).toLocaleString("ar"),
    );
}
el("plan").onreset = () => {
  el("plan").elements.code.readOnly = false;
  delete el("plan").dataset.revision;
};
el("plan").onsubmit = (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  run(
    "plan",
    {
      ...data,
      days: Number(data.days),
      grace: Number(data.grace),
      revision: e.target.dataset.revision,
    },
    e.target,
  );
};
el("renew").onsubmit = (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  const option = e.target.elements.code.selectedOptions[0];
  if (confirm("هل استلمت دفعة " + option.text + " للمتجر " + data.slug + "؟"))
    run("renew", { ...data, revision: option.dataset.revision }, e.target);
};

function render({ stores, events, plans, revenue, receipts }) {
  billing(stores, plans, revenue, receipts);
  el("stores").replaceChildren();
  el("events").replaceChildren();
  el("counts").textContent =
    "إجمالي المتاجر " +
    stores.length +
    " • النشطة " +
    stores.filter(
      (s) =>
        s.status === "active" && !["expired", "pending"].includes(s.billing),
    ).length;
  for (const s of stores) {
    const active = s.status === "active";
    const article = row(
      "stores",
      s.name,
      s.slug,
      active ? states[s.billing] : "معلّق يدوياً • " + states[s.billing],
      s.plan_code || "",
      s.paid_until
        ? "ينتهي " +
            new Date(s.paid_until).toLocaleString("ar") +
            " • السماح حتى " +
            new Date(s.access_until).toLocaleString("ar")
        : "",
    );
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
      el("plan").reset();
      el("renew").reset();
      if (action === "login")
        el("notice").textContent = "تحقق من بيانات الدخول";
      return;
    }
    if (!response.ok)
      throw Error(
        response.status === 409
          ? "تحقق من تكرار المرجع أو المعرّف وحدّث الصفحة. تغيير الباقة متاح بعد نهاية المدة المدفوعة."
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
    el("notice").scrollIntoView();
  }
}
for (const id of ["login", "create"])
  el(id).onsubmit = (event) => {
    event.preventDefault();
    run(id, Object.fromEntries(new FormData(event.target)), event.target);
  };
el("exit").onclick = () => run("logout");
run("overview");
