const el = (id) => document.getElementById(id);
const pages = [...document.querySelectorAll(".content>section")];
const nav = document.querySelector("nav");
for (const [i, page] of pages.entries()) {
  const a = document.createElement("a");
  a.href = "#" + page.id;
  a.textContent = page.querySelector("h1").textContent;
  const icon = document.createElement("span");
  icon.textContent = ["◫", "▤", "♙", "◎", "◇", "◒", "◷"][i];
  icon.setAttribute("aria-hidden", "true");
  a.prepend(icon);
  nav.append(a);
}
function navigate() {
  const selected =
    pages.find((page) => page.id === location.hash.slice(1)) || pages[0];
  for (const page of pages) page.hidden = page !== selected;
  for (const a of nav.children)
    a.setAttribute(
      "aria-current",
      a.hash === "#" + selected.id ? "page" : "false",
    );
  document.title = selected.querySelector("h1").textContent + " | ShadowXSaaS";
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", navigate);
el("notice").onclick = () => (el("notice").textContent = "");
navigate();
function setTheme(dark) {
  document.documentElement.classList.toggle("dark", dark);
  el("theme").textContent = dark ? "☀ فاتح" : "☾ داكن";
}
setTheme(
  (localStorage.getItem("appearance") ||
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) ===
    "dark",
);
el("theme").onclick = () => {
  const dark = !document.documentElement.classList.contains("dark");
  setTheme(dark);
  localStorage.setItem("appearance", dark ? "dark" : "light");
};
function ask(message) {
  const dialog = el("ask");
  el("question").textContent = message;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((resolve) =>
    dialog.addEventListener(
      "close",
      () => resolve(dialog.returnValue === "yes"),
      { once: true },
    ),
  );
}
function filter(key) {
  const query = el(key + "Query")
    .value.toLowerCase()
    .trim();
  const status = el(key + "Filter").value;
  let visible = 0;
  for (const tr of el(key).rows) {
    tr.hidden =
      !tr.dataset.search.includes(query) ||
      (!!status && !tr.dataset.tags.split(" ").includes(status));
    if (!tr.hidden) visible++;
  }
  el(key + "Empty").hidden = visible > 0;
}
for (const key of ["team", "stores"]) {
  el(key + "Query").oninput = el(key + "Filter").onchange = () => filter(key);
}
function tabulate(key, tags, ...fields) {
  const tr = el(key).insertRow();
  tr.dataset.tags = tags;
  tr.dataset.search = fields.slice(0, 3).join(" ").toLowerCase();
  fields.forEach((value, i) => {
    const cell = tr.insertCell();
    cell.dataset.title =
      el(key).closest("table").tHead.rows[0].cells[i].textContent;
    cell.textContent = value || "—";
  });
  const actions = tr.insertCell();
  actions.className = "actions";
  return actions;
}
const available = (s) =>
  s.status === "active" && !["expired", "pending"].includes(s.billing);
function dashboard(stores, revenue, monthly, events) {
  for (const id of ["counts", "chart", "attention", "recent"])
    el(id).replaceChildren();
  const active = stores.filter(available).length;
  for (const [label, value] of [
    ["إجمالي التحصيل", "$" + revenue],
    ["إجمالي المتاجر", stores.length],
    ["المتاجر النشطة", active],
    ["اشتراكات مدفوعة", stores.filter((s) => s.billing === "paid").length],
  ])
    row("counts", label, value);
  const max = Math.max(1, ...monthly.map((m) => Number(m.total)));
  for (const { month, total } of monthly) {
    const bar = document.createElement("progress");
    bar.max = max;
    bar.value = Number(total);
    bar.setAttribute("aria-label", month);
    const line = row("chart", month, "$" + total);
    line.firstChild.after(bar);
  }
  for (const key of ["pending", "grace", "expired", "suspended"]) {
    const count = stores.filter((s) =>
      key === "suspended"
        ? s.status === key
        : s.status === "active" && s.billing === key,
    ).length;
    const b = document.createElement("button");
    b.textContent = (states[key] || "معلّق يدوياً") + "  ·  " + count;
    b.onclick = () => {
      el("storesQuery").value = "";
      el("storesFilter").value = key;
      filter("stores");
      location.hash = "shops";
    };
    el("attention").append(b);
  }
  if (!events.length) row("recent", "لا توجد عمليات بعد");
  for (const e of events.slice(0, 4))
    row(
      "recent",
      labels[e.action] || e.action,
      e.slug || "المنصة",
      e.username,
      new Date(e.happened_at).toLocaleString("ar"),
    );
}
let pending = 0,
  toast;

const labels = {
  staff: "إضافة موظف",
  profile: "تعديل بيانات الحساب",
  resetPassword: "إعادة تعيين كلمة المرور",
  enable: "تفعيل العضوية",
  disable: "تعطيل العضوية",
  permissions: "تعديل الصلاحيات",
  revoke: "إنهاء الجلسات",
  domain: "طلب ربط نطاق",
  subdomain: "إنشاء نطاق فرعي",
  verify: "تحقق من TXT",
  primary: "تعيين كرئيسي",
  unlink: "فصل النطاق",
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
const resources = {
  products: "المنتجات",
  staff: "الموظفون النشطون",
  domains: "النطاقات الخاصة",
  providers: "المزوّدون",
};
for (const [key, title] of Object.entries(resources)) {
  const label = document.createElement("label");
  label.textContent = title;
  const input = document.createElement("input");
  input.type = "number";
  input.min = "0";
  input.max = "1000000";
  input.placeholder = "غير محدود";
  input.dataset.resource = key;
  label.append(input);
  el("limits").append(label);
}
function renderUsage(parent, s) {
  const details = document.createElement("details");
  const heading = document.createElement("summary");
  let alert = false;
  details.append(heading);
  for (const [key, title] of Object.entries(resources)) {
    const used = s.usage?.[key] ?? 0;
    const max = s.limits?.[key];
    const line = document.createElement("p");
    line.textContent = title + " • " + used + " من " + (max ?? "∞");
    if (max === 0 && !used) line.textContent = title + " • غير متاح";
    else if (max !== undefined && used >= max * 0.8) {
      alert = true;
      line.className = "warn";
      line.textContent +=
        used > max
          ? " • تجاوز الحد"
          : used === max
            ? " • مكتمل"
            : " • اقترب من الحد";
    }
    details.append(line);
  }
  if (s.limits?.buy === false) details.append("الشراء معطّل ");
  if (s.limits?.deposit === false) details.append("الإيداع معطّل");
  heading.textContent = alert ? "تنبيه السعة" : "الاستهلاك";
  if (alert) heading.className = "warn";
  parent.append(details);
}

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
      p.limits?.buy === false ? "الشراء معطّل" : "الشراء متاح",
      p.limits?.deposit === false ? "الإيداع معطّل" : "الإيداع متاح",
      Object.entries(resources)
        .map(([k, label]) => label + " " + (p.limits?.[k] ?? "∞"))
        .join(" • "),
    );
    const button = document.createElement("button");
    button.textContent = "تعديل";
    button.onclick = async () => {
      el("editor").open = true;
      for (const input of edit.querySelectorAll("input:not([type=checkbox])"))
        input.value = input.dataset.resource
          ? (p.limits?.[input.dataset.resource] ?? "")
          : p[input.name];
      el("allowBuy").checked = p.limits?.buy !== false;
      el("allowDeposit").checked = p.limits?.deposit !== false;
      edit.elements.code.readOnly = true;
      edit.dataset.revision = p.revision;
      edit.elements.title.focus();
    };
    article.append(button);
  }
  if (!plans.length) row("plans", "لم تُضف أي باقة بعد");
  if (!receipts.length) row("receipts", "لا توجد دفعات مسجّلة بعد");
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
el("plan").onsubmit = async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  run(
    "plan",
    {
      ...data,
      limits: {
        buy: el("allowBuy").checked,
        deposit: el("allowDeposit").checked,
        ...Object.fromEntries(
          [...el("limits").querySelectorAll("input")]
            .filter((i) => i.value !== "")
            .map((i) => [i.dataset.resource, Number(i.value)]),
        ),
      },
      days: Number(data.days),
      grace: Number(data.grace),
      revision: e.target.dataset.revision,
    },
    e.target,
  );
};
el("renew").onsubmit = async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  const option = e.target.elements.code.selectedOptions[0];
  if (await ask("هل استلمت دفعة " + option.text + " للمتجر " + data.slug + "؟"))
    run("renew", { ...data, revision: option.dataset.revision }, e.target);
};

el("domain").onsubmit = async (e) => {
  e.preventDefault();
  run("domain", Object.fromEntries(new FormData(e.target)), e.target);
};
function renderDomains(stores, domains, zone) {
  el("zone").textContent = zone
    ? "النطاقات التلقائية تحت " + zone
    : "النطاقات التلقائية غير مفعّلة";
  el("domains").replaceChildren();
  const select = el("domain").elements.slug;
  select.replaceChildren(new Option("اختر المتجر", ""));
  function button(article, action, slug, host) {
    const b = document.createElement("button");
    b.textContent = labels[action];
    if (action === "unlink") b.className = "warn";
    b.onclick = async () => {
      if (action === "verify" || (await ask(labels[action] + " " + host + "؟")))
        run(action, { slug, host });
    };
    article.append(b);
  }
  for (const { slug, name } of stores) {
    select.add(new Option(name + " • " + slug, slug));
    const auto = slug + "." + zone;
    if (zone && !domains.some((d) => d.host === auto))
      button(row("domains", slug, auto), "subdomain", slug, auto);
  }
  for (const { slug, host, verified, challenge, is_primary } of domains) {
    const article = row(
      "domains",
      slug,
      host,
      is_primary ? "رئيسي" : verified ? "موثّق" : "بانتظار التحقق",
    );
    if (!verified && challenge) {
      for (const value of ["_shadowx." + host, challenge]) {
        const code = document.createElement("code");
        code.dir = "ltr";
        code.textContent = value;
        article.append(code);
      }
      button(article, "verify", slug, host);
    }
    if (verified && !is_primary) button(article, "primary", slug, host);
    if (!is_primary) button(article, "unlink", slug, host);
  }
}
const teamStore = el("teamStore");
teamStore.onchange = () => {
  el("team").replaceChildren();
  el("staffEditor").replaceChildren();
  filter("team");
  el("teamInfo").textContent = teamStore.selectedOptions[0]?.dataset.info || "";
  if (teamStore.value) run("team", { slug: teamStore.value });
};
function renderTeam({ slug, members, sections }) {
  if (teamStore.value !== slug || el("panel").hidden) return;
  const team = el("team");
  team.replaceChildren();
  const primary = teamStore.selectedOptions[0].dataset.primary === "true";
  function editor(parent, action, member) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = labels[action];
    const form = el("accountForm").content.firstElementChild.cloneNode(true);
    for (const input of form.querySelectorAll("input")) {
      const keep =
        action === "staff" ||
        (action === "profile" && input.name !== "password") ||
        (action === "resetPassword" && input.name === "password");
      if (!keep) input.parentElement.remove();
    }
    if (action === "profile") {
      form.elements.fullName.value = member.full_name;
      form.elements.username.value = member.username;
    }
    if (action === "permissions") {
      for (const section of sections) {
        const label = document.createElement("label");
        const input = document.createElement("input");
        input.type = "checkbox";
        input.name = "section";
        input.value = section;
        input.checked = member.permissions[section] === true;
        label.append(input, section);
        form.insertBefore(label, form.lastElementChild);
      }
    }
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (
        member &&
        !(await ask(
          labels[action] + " للحساب " + member.username + " وإنهاء جلساته؟",
        ))
      )
        return;
      const data = new FormData(form);
      const fields =
        action === "permissions"
          ? { permissions: data.getAll("section") }
          : Object.fromEntries(data);
      run(action, { slug, adminId: member?.id, ...fields }, form);
    };
    details.append(summary, form);
    parent.append(details);
  }
  editor(el("staffEditor"), "staff");

  for (const member of members) {
    const owner = member.role === "owner";
    const card = tabulate(
      "team",
      member.role + (!member.active || !member.enabled ? " disabled" : ""),
      member.full_name,
      member.username,
      "#" + member.id,
      owner ? "مالك" : "موظف",
      !member.enabled
        ? "الحساب الأساسي معطّل"
        : member.active
          ? "نشط"
          : "العضوية معطّلة",
      "الجلسات النشطة " + member.sessions,
    );
    const locked = owner && primary;
    for (const action of locked
      ? ["revoke"]
      : ["revoke", member.active ? "disable" : "enable"]) {
      const b = document.createElement("button");
      b.textContent = labels[action];
      if (action === "disable") b.className = "warn";
      b.onclick = async () => {
        if (await ask(labels[action] + " للحساب " + member.username + "؟"))
          run(action, { slug, adminId: member.id });
      };
      card.append(b);
    }
    if (locked) continue;
    editor(card, "profile", member);
    editor(card, "resetPassword", member);
    if (!owner) editor(card, "permissions", member);
  }
  filter("team");
}

function render({
  monthly,
  stores,
  events,
  plans,
  revenue,
  receipts,
  domains,
  zone,
}) {
  const previous = teamStore.value;
  teamStore.replaceChildren(new Option("اختر المتجر", ""));
  for (const s of stores) {
    const option = new Option(s.name + " • " + s.slug, s.slug);
    option.dataset.primary = s.is_primary;
    option.dataset.info = [
      s.status === "active" ? "مفعّل" : "معلّق",
      states[s.billing],
      s.plan_code,
      s.paid_until && new Date(s.paid_until).toLocaleString("ar"),
    ]
      .filter(Boolean)
      .join(" • ");
    teamStore.add(option);
  }
  teamStore.value = previous;
  teamStore.onchange();
  renderDomains(stores, domains, zone);
  billing(stores, plans, revenue, receipts);
  el("stores").replaceChildren();
  el("events").replaceChildren();
  dashboard(stores, revenue, monthly, events);
  for (const s of stores) {
    const active = s.status === "active";
    const article = tabulate(
      "stores",
      active ? s.billing + (available(s) ? " active" : "") : "suspended",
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
    renderUsage(article, s);
    if (s.is_primary) {
      article.append("المتجر الرئيسي");
      continue;
    }
    const action = active ? "suspend" : "activate";
    const button = document.createElement("button");
    button.textContent = labels[action];
    if (active) button.className = "warn";
    button.onclick = async () => {
      if (await ask(labels[action] + " متجر " + s.slug + "؟"))
        run(action, { slug: s.slug });
    };
    article.append(button);
  }
  filter("stores");
  for (const e of events)
    row(
      "events",
      labels[e.action],
      e.slug || "",
      e.domain_host || (e.target_admin_id ? "#" + e.target_admin_id : ""),
      e.username,
      new Date(e.happened_at).toLocaleString("ar"),
    );
}
async function run(action, data = {}, form) {
  if (!pending++) {
    el("loading").hidden = false;
    document.querySelector("main").setAttribute("aria-busy", "true");
    el("panel").inert = el("login").inert = true;
    el("exit").disabled = true;
  }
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
      const expired = !el("panel").hidden && response.status === 401;
      el("done").textContent = "";
      el("panel").hidden = el("exit").hidden = true;
      el("login").hidden = false;
      teamStore.replaceChildren();
      el("team").replaceChildren();
      el("staffEditor").replaceChildren();
      filter("team");
      for (const id of ["login", "domain", "create"]) el(id).reset();
      for (const key of ["team", "stores"]) {
        el(key + "Query").value = "";
        el(key + "Filter").value = "";
      }
      if (expired)
        el("notice").textContent = "انتهت الجلسة. سجّل الدخول مجددًا.";
      el("plan").reset();
      el("renew").reset();
      if (action === "login")
        el("notice").textContent = "تحقق من بيانات الدخول";
      return;
    }
    if (
      response.status === 409 &&
      response.headers.get("content-type")?.includes("application/json")
    ) {
      const problem = await response.json();
      if (problem.error === "plan_limit")
        throw Error(
          "بلغ المتجر حد الباقة في فئة " +
            resources[problem.resource] +
            ". راجع الاستهلاك في صفحة المتاجر.",
        );
    }
    if (response.status === 429)
      throw Error("تم تجاوز عدد المحاولات. انتظر قليلًا ثم حاول مجددًا.");
    if (!response.ok)
      throw Error(
        [
          "staff",
          "profile",
          "resetPassword",
          "permissions",
          "enable",
          "disable",
          "revoke",
          "team",
        ].includes(action)
          ? "تعذر تنفيذ إجراء الحساب. تحقق من اسم المستخدم والبيانات وصلاحيات الحساب."
          : response.status === 422
            ? "لم نجد سجل TXT المطابق. تحقق من الاسم والقيمة وانتظر انتشار السجل."
            : ["domain", "verify", "subdomain", "primary", "unlink"].includes(
                  action,
                )
              ? "النطاق غير صالح أو محجوز أو الإجراء غير متاح."
              : response.status === 409
                ? "تحقق من تكرار المرجع أو المعرّف وحدّث الصفحة. تغيير الباقة متاح بعد نهاية المدة المدفوعة."
                : "تعذر تنفيذ العملية. تحقق من البيانات.",
      );
    if (action === "team") return renderTeam(await response.json());
    form?.reset();
    if (action !== "overview") {
      clearTimeout(toast);
      el("done").textContent =
        action === "login" ? "تم تسجيل الدخول" : "تم حفظ الإجراء";
      toast = setTimeout(() => (el("done").textContent = ""), 3000);
      return run("overview");
    }
    render(await response.json());
    el("panel").hidden = el("exit").hidden = false;
    el("login").hidden = true;
  } catch (error) {
    el("notice").textContent =
      error instanceof TypeError
        ? "تعذر تحميل البيانات. تحقق من الاتصال وحدّث الصفحة قبل إعادة المحاولة."
        : error.message;
  } finally {
    if (!--pending) {
      el("loading").hidden = true;
      document.querySelector("main").removeAttribute("aria-busy");
      el("panel").inert = el("login").inert = false;
      el("exit").disabled = false;
    }
  }
}
for (const id of ["login", "create"])
  el(id).onsubmit = (event) => {
    event.preventDefault();
    run(id, Object.fromEntries(new FormData(event.target)), event.target);
  };
el("exit").onclick = async () => {
  if (await ask("تسجيل الخروج من لوحة المنصة؟")) run("logout");
};
run("overview");
