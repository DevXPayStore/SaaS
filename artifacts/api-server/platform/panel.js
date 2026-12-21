const el = (id) => document.getElementById(id);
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

el("domain").onsubmit = (e) => {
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
    b.onclick = () => {
      if (action === "verify" || confirm(labels[action] + " " + host + "؟"))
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
    form.onsubmit = (e) => {
      e.preventDefault();
      if (
        member &&
        !confirm(
          labels[action] + " للحساب " + member.username + " وإنهاء جلساته؟",
        )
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
  if (!primary) editor(team, "staff");
  if (!members.length) row("team", "لا توجد عضويات لهذا المتجر");
  for (const member of members) {
    const owner = member.role === "owner";
    const card = row(
      "team",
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
      b.onclick = () => {
        if (confirm(labels[action] + " للحساب " + member.username + "؟"))
          run(action, { slug, adminId: member.id });
      };
      card.append(b);
    }
    if (locked) continue;
    editor(card, "profile", member);
    editor(card, "resetPassword", member);
    if (!owner) editor(card, "permissions", member);
  }
}

function render({ stores, events, plans, revenue, receipts, domains, zone }) {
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
      e.domain_host || (e.target_admin_id ? "#" + e.target_admin_id : ""),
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
      teamStore.replaceChildren();
      el("team").replaceChildren();
      el("create").reset();
      el("plan").reset();
      el("renew").reset();
      if (action === "login")
        el("notice").textContent = "تحقق من بيانات الدخول";
      return;
    }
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
                : response.status === 429
                  ? "انتظر دقيقة قبل المحاولة"
                  : "تعذر تنفيذ العملية. تحقق من البيانات.",
      );
    if (action === "team") return renderTeam(await response.json());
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
