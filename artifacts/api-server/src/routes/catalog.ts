import { Router, type Request, type Response } from "express";
import { db as legacyDb, categoriesTable, productGroupsTable, productsTable, newsTable, bannersTable, settingsTable, productPageConfigTable, socialLinksTable } from "@workspace/db";
import { and, asc, eq, ilike, sql } from "drizzle-orm";
import {
  ListCategoriesResponse,
  ListProductsResponse,
  ListFeaturedProductsResponse,
  GetProductResponse,
  ListNewsResponse,
  ListBannersResponse,
} from "@workspace/api-zod";
import { addUnitPrices } from "../lib/pricing.js";

type CatalogHandler = (req: Request, res: Response, db: typeof legacyDb) => Promise<unknown>;
const handlers = new Map<string, CatalogHandler>();

export function catalogRouter(run: (req: Request, res: Response, handler: CatalogHandler) => Promise<unknown>) {
  const router = Router();
  for (const [path, handler] of handlers) {
    router.get(path, (req, res, next) => {
      void run(req, res, handler).catch(next);
    });
  }
  return router;
}

function setPublicCacheHeaders(res: Response) {
  res.setHeader("Cache-Control", "public, max-age=15, stale-while-revalidate=60");
}

function productRow(p: typeof productsTable.$inferSelect, categoryName: string) {
  const finalPriceUsd =
    p.finalUnitPrice != null
      ? Number(p.finalUnitPrice)
      : Number(addUnitPrices(p.providerUnitPrice ?? p.basePriceUsd ?? 0, p.storeProfitPerUnit ?? p.priceUsd ?? 0));
  const minQty = p.minQuantity ?? (p.minQty != null ? Number(p.minQty) : 1);
  const safeMinQty = Number.isFinite(Number(minQty)) && Number(minQty) > 0 ? Number(minQty) : 1;
  const quantityValues = Array.isArray(p.quantityValues)
    ? p.quantityValues
        .map((value) => Number(value))
        .filter((value) => Number.isInteger(value) && value > 0)
        .sort((a, b) => a - b)
    : undefined;

  let productParams: string[] | null = null;
  if (Array.isArray(p.params)) {
    const cleaned = p.params.map(String).map((s: string) => s.trim()).filter(Boolean);
    productParams = cleaned.length > 0 ? cleaned : null;
  } else if (typeof (p as any).params === "string") {
    try {
      const parsed = JSON.parse((p as any).params);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.map(String).map((s: string) => s.trim()).filter(Boolean);
        productParams = cleaned.length > 0 ? cleaned : null;
      }
    } catch {}
  }

  const isPackage = String(p.productType || "amount").toLowerCase() === "package";
  const effectiveQty = isPackage ? 1 : safeMinQty;

  return {
    id: String(p.id),
    name: p.name,
    categoryId: String(p.categoryId),
    groupId: p.groupId != null ? String(p.groupId) : undefined,
    categoryName,
    image: p.image,
    order: p.order,
    priceUsd: finalPriceUsd,
    minTotalUsd: Number((finalPriceUsd * effectiveQty).toFixed(8)),
    priceSyp: Number(p.priceSyp),
    // Task #96e: normalize (defensive) even if DB has uppercase
    productType: (String(p.productType || "amount").toLowerCase() === "package"
      ? "package"
      : "amount") as "amount" | "package",
    isSingleQuantity: isPackage,
    available: p.available,
    minQty: isPackage ? 1 : safeMinQty,
    maxQty: isPackage ? 1 : (p.maxQuantity ?? (p.maxQty != null ? Number(p.maxQty) : undefined)),
    quantityType: p.quantityType,
    quantityValues,
    params: productParams,
    description: p.description ?? undefined,
    featured: p.featured,
  };
}

handlers.set("/categories", async (_req, res, db) => {
  try {
    setPublicCacheHeaders(res);
    const cats = await db.select().from(categoriesTable).orderBy(asc(categoriesTable.order));
    const counts = await db
      .select({ cid: productsTable.categoryId, c: sql<number>`count(*)::int` })
      .from(productsTable)
      .groupBy(productsTable.categoryId);
    const map = new Map(counts.map((c) => [c.cid, c.c]));
    const data = ListCategoriesResponse.parse(
      cats.map((c) => ({
        id: String(c.id),
        name: c.name,
        image: c.image,
        imageVersion: `${c.id}:${c.image}`,
        order: c.order,
        active: c.active,
        productCount: map.get(c.id) ?? 0,
        columnsCount: Number(c.columnsCount ?? 2),
      })),
    );
    res.json(data);
  } catch (error) {
    console.error("🔥 FULL ERROR in /categories:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

handlers.set("/products", async (req, res, db) => {
  try {
    setPublicCacheHeaders(res);
    const { categoryId, groupId, q } = req.query as { categoryId?: string; groupId?: string; q?: string };
    const conds = [eq(productsTable.available, true)];
    if (categoryId) conds.push(eq(productsTable.categoryId, Number(categoryId)));
    if (groupId) {
      conds.push(eq(productsTable.groupId, Number(groupId)));
    } else if (categoryId) {
      conds.push(sql`${productsTable.groupId} IS NULL`);
    }
    if (q) conds.push(ilike(productsTable.name, `%${q}%`));
    const rows = await db
      .select({
        p: productsTable,
        cname: categoriesTable.name,
      })
      .from(productsTable)
      .innerJoin(categoriesTable, eq(categoriesTable.id, productsTable.categoryId))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(asc(productsTable.order), asc(productsTable.id));
    res.json(ListProductsResponse.parse(rows.map((r) => productRow(r.p, r.cname))));
  } catch (error) {
    console.error("🔥 FULL ERROR in /products:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

handlers.set("/product-groups", async (req, res, db) => {
  try {
    const { categoryId } = req.query as { categoryId?: string };
    const conds = [eq(productGroupsTable.active, true)];
    if (categoryId) conds.push(eq(productGroupsTable.categoryId, Number(categoryId)));

    const rows = await db
      .select({
        g: productGroupsTable,
        productCount: sql<number>`count(${productsTable.id})::int`,
      })
      .from(productGroupsTable)
      .leftJoin(
        productsTable,
        and(eq(productsTable.groupId, productGroupsTable.id), eq(productsTable.available, true)),
      )
      .where(and(...conds))
      .groupBy(productGroupsTable.id)
      .orderBy(asc(productGroupsTable.order), asc(productGroupsTable.id));

    res.json(
      rows.map((r) => ({
        id: String(r.g.id),
        categoryId: String(r.g.categoryId),
        name: r.g.name,
        image: r.g.image,
        imageVersion: `${r.g.id}:${r.g.image}`,
        order: r.g.order,
        active: r.g.active,
        productCount: Number(r.productCount || 0),
      })),
    );
  } catch (error) {
    console.error("🔥 FULL ERROR in /product-groups:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

handlers.set("/products/featured", async (_req, res, db) => {
  try {
    const rows = await db
      .select({ p: productsTable, cname: categoriesTable.name })
      .from(productsTable)
      .innerJoin(categoriesTable, eq(categoriesTable.id, productsTable.categoryId))
      .where(and(eq(productsTable.featured, true), eq(productsTable.available, true)))
      .orderBy(asc(productsTable.order), asc(productsTable.id));
    res.json(ListFeaturedProductsResponse.parse(rows.map((r) => productRow(r.p, r.cname))));
  } catch (error) {
    console.error("🔥 FULL ERROR in /products/featured:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

handlers.set("/products/:id", async (req, res, db) => {
  try {
    const id = Number(req.params.id);
    const rows = await db
      .select({ p: productsTable, cname: categoriesTable.name })
      .from(productsTable)
      .innerJoin(categoriesTable, eq(categoriesTable.id, productsTable.categoryId))
      .where(and(eq(productsTable.id, id), eq(productsTable.available, true)))
      .limit(1);
    if (!rows.length) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json(GetProductResponse.parse(productRow(rows[0]!.p, rows[0]!.cname)));
  } catch (error) {
    console.error("🔥 FULL ERROR in /products/:id:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

handlers.set("/news", async (_req, res, db) => {
  try {
    const rows = await db.select().from(newsTable).where(eq(newsTable.active, true));
    res.json(
      ListNewsResponse.parse(
        rows.map((n) => ({
          id: String(n.id),
          content: n.content,
          type: n.type as "general" | "offer" | "alert" | "new_service",
        })),
      ),
    );
  } catch (error) {
    console.error("🔥 FULL ERROR in /news:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

const handleGetBanners = async (_req: Request, res: Response, db: typeof legacyDb) => {
  try {
    setPublicCacheHeaders(res);
    const rows = await db.select().from(bannersTable).where(eq(bannersTable.active, true)).orderBy(asc(bannersTable.order));
    res.json(
      rows.map((b) => ({
        id: String(b.id),
        image: b.image,
        title: b.title,
        description: b.description ?? undefined,
        link: b.link ?? undefined,
        order: b.order,
        active: b.active,
        featured: b.featured,
        showDiscoverBtn: b.showDiscoverBtn ?? false,
        showAutoExecBtn: b.showAutoExecBtn ?? false,
        showReliableBtn: b.showReliableBtn ?? false,
        showFeaturedBtn: b.showFeaturedBtn ?? false,
        show_discover_btn: b.showDiscoverBtn ?? false,
        show_auto_exec_btn: b.showAutoExecBtn ?? false,
        show_reliable_btn: b.showReliableBtn ?? false,
        show_featured_btn: b.showFeaturedBtn ?? false,
      })),
    );
  } catch (error) {
    console.error("🔥 FULL ERROR in /banners:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
};

handlers.set("/banners", handleGetBanners);
handlers.set("/public/banners", handleGetBanners);

handlers.set("/public/banners/featured", async (_req, res, db) => {
  try {
    const rows = await db
      .select()
      .from(bannersTable)
      .where(and(eq(bannersTable.active, true), eq(bannersTable.featured, true)))
      .orderBy(asc(bannersTable.order));
    res.json(
      rows.map((b) => ({
        id: String(b.id),
        image: b.image,
        title: b.title,
        description: b.description ?? undefined,
        link: b.link ?? undefined,
        order: b.order,
        active: b.active,
        featured: b.featured,
        showDiscoverBtn: b.showDiscoverBtn ?? false,
        showAutoExecBtn: b.showAutoExecBtn ?? false,
        showReliableBtn: b.showReliableBtn ?? false,
        showFeaturedBtn: b.showFeaturedBtn ?? false,
        show_discover_btn: b.showDiscoverBtn ?? false,
        show_auto_exec_btn: b.showAutoExecBtn ?? false,
        show_reliable_btn: b.showReliableBtn ?? false,
        show_featured_btn: b.showFeaturedBtn ?? false,
      })),
    );
  } catch (error) {
    console.error("🔥 FULL ERROR in /public/banners/featured:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

handlers.set("/public/settings/show-featured-offers", async (_req, res, db) => {
  try {
    const [row] = await db.select().from(settingsTable).where(eq(settingsTable.key, "show_featured_offers")).limit(1);
    const val = row?.value;
    const showFeaturedOffers = val === "true" || val === true || val === undefined;
    res.json({ showFeaturedOffers, value: String(showFeaturedOffers) });
  } catch (error) {
    res.json({ showFeaturedOffers: true, value: "true" });
  }
});

const DEFAULT_PRODUCT_SECTIONS = [
  { id: "image", visible: true, order: 1, label: "صورة المنتج والبدائل", title: "صورة المنتج" },
  { id: "title", visible: true, order: 2, label: "اسم المنتج والتصنيف وحالة التوفر", title: "اسم المنتج" },
  { id: "price", visible: true, order: 3, label: "السعر المباشر والمجموع الكلي", title: "السعر" },
  { id: "rating", visible: true, order: 4, label: "شارات التقييم وشارات الخدمة", title: "التقييمات" },
  { id: "description", visible: true, order: 5, label: "وصف المنتج والملاحظات", title: "تفاصيل وملاحظات المنتج:" },
  { id: "quantity", visible: true, order: 6, label: "تحديد الكمية وباقات الشحن", title: "حدد الكمية المطلوبة:" },
  { id: "add_to_cart", visible: true, order: 7, label: "زر الإضافة إلى السلة", title: "إضافة إلى السلة", button_text: "إضافة إلى السلة" },
  { id: "buy_now", visible: true, order: 8, label: "زر الشراء وتأكيد الطلب", title: "تأكيد الشراء الفوري", button_text: "تأكيد الشراء الفوري" },
  { id: "guarantees", visible: true, order: 9, label: "شارات الأمان والضمان الفوري", title: "ضمانات وأمان الخدمة في المتجر" },
  { id: "reviews", visible: true, order: 10, label: "آراء وتقييمات العملاء", title: "تقييمات وآراء العملاء على الخدمة" },
  { id: "related_products", visible: true, order: 11, label: "منتجات ذات صلة من نفس القسم", title: "منتجات ذات صلة بنفس القسم" },
  { id: "share_buttons", visible: true, order: 12, label: "أزرار المشاركة والمفضلة", title: "مشاركة والمفضلة" },
  { id: "specifications", visible: false, order: 13, label: "المواصفات التقنية والشحن", title: "المواصفات والتفاصيل التقنية" }
];

const DEFAULT_PRODUCT_CUSTOMIZATION = {
  image_size: "250px",
  price_color: "",
  button_color: "",
  button_text_color: "",
  bg_color: "",
  text_color: "",
  border_color: "",
  border_radius: "16px",
  font_family: "Cairo",
  product_name_color: "",
  info_box_bg_color: "",
  default_unit_price: 0,
  total_amount: 0,
  direct_shipping_label: "مطلوب للشحن المباشر",
  unit_price_color: "",
  quantity_label_color: "",
  quantity_value_color: "",
  quantity_button_color: "",
  quantity_button_bg: "",
  player_id_label_color: "",
  player_id_input_border: "",
  player_id_input_focus: "",
  player_id_input_bg: "",
  player_id_input_text: "",
  breadcrumb_text_color: "",
  breadcrumb_active_color: "",
  action_buttons_color: "",
  action_buttons_bg: "transparent",
  total_price_color: "",
  purchase_button_text: "",
  purchase_button_bg: "",
  disclaimer_text_color: "",
  page_bg_color: "",
  general_text_color: ""
};

const handleGetProductPageSettings = async (_req: Request, res: Response, db: typeof legacyDb) => {
  try {
    let dbConfig: any = null;
    try {
      const configRows = await db.select().from(productPageConfigTable).limit(1);
      if (Array.isArray(configRows) && configRows.length > 0) {
        dbConfig = configRows[0];
      }
    } catch (e) {
      // fallback
    }

    const rows = await db.select().from(settingsTable);
    const map = new Map<string, any>();
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (row.key) {
          let val = row.value;
          if (typeof val === "string") {
            try { val = JSON.parse(val); } catch {}
          }
          map.set(row.key, val);
        }
      }
    }

    const sections = dbConfig?.sections || map.get("product_page_layout") || DEFAULT_PRODUCT_SECTIONS;
    const customization = dbConfig?.customization || map.get("product_page_style") || DEFAULT_PRODUCT_CUSTOMIZATION;
    const useLegacy = map.get("use_legacy_product_page") ?? map.get("product_legacy_mode") ?? false;

    const result: Record<string, any> = {
      sections,
      customization,
      use_legacy_product_page: Boolean(useLegacy === true || useLegacy === "true"),
      // Backwards compatibility flat properties
      product_image_size: customization.image_size || map.get("product_image_size") || "250px",
      product_layout_order: Array.isArray(sections) ? sections.map((s: any) => s.id) : ["image", "title", "price", "description", "quantity", "buy_now", "reviews", "related_products", "guarantees"],
      product_show_reviews: map.get("product_show_reviews") !== undefined ? map.get("product_show_reviews") : true,
      product_show_related: map.get("product_show_related") !== undefined ? map.get("product_show_related") : true,
      product_show_guarantees: map.get("product_show_guarantees") !== undefined ? map.get("product_show_guarantees") : true,
      product_bg_color: customization.bg_color || map.get("product_bg_color") || "#1A1A1A",
      product_text_color: customization.text_color || map.get("product_text_color") || "#FFFFFF",
      product_button_color: customization.button_color || map.get("product_button_color") || "#C8A45C",
      product_border_color: customization.border_color || map.get("product_border_color") || "#C8A45C",
      product_legacy_mode: Boolean(useLegacy === true || useLegacy === "true"),
    };

    res.json(result);
  } catch (error) {
    res.json({
      sections: DEFAULT_PRODUCT_SECTIONS,
      customization: DEFAULT_PRODUCT_CUSTOMIZATION,
      use_legacy_product_page: false,
      product_image_size: "250px",
      product_bg_color: "#1A1A1A",
      product_text_color: "#FFFFFF",
      product_button_color: "#C8A45C",
      product_border_color: "#C8A45C",
      product_legacy_mode: false,
    });
  }
};

handlers.set("/public/product-page-settings", handleGetProductPageSettings);
handlers.set("/public/product-page-config", handleGetProductPageSettings);
handlers.set("/product-page-settings", handleGetProductPageSettings);
handlers.set("/product-page-config", handleGetProductPageSettings);

handlers.set("/social-links", async (_req, res, db) => {
  try {
    const links = await db.select().from(socialLinksTable).where(eq(socialLinksTable.active, true)).orderBy(asc(socialLinksTable.order));
    res.json(links);
  } catch (error) {
    res.json([]);
  }
});

handlers.set("/public/social-links", async (_req, res, db) => {
  try {
    const links = await db.select().from(socialLinksTable).where(eq(socialLinksTable.active, true)).orderBy(asc(socialLinksTable.order));
    res.json(links);
  } catch (error) {
    res.json([]);
  }
});

const DEFAULT_ABOUT_US_CONFIG = {
  title: "من نحن",
  subtitle: "نحن منصة رقمية متكاملة تقدم حلولاً مبتكرة في عالم التجارة الإلكترونية والخدمات الرقمية",
  sections: [
    {
      id: "intro",
      type: "text",
      title: "قصتنا",
      content: "بدأت رحلتنا في تقديم أسرع وأرقى الخدمات الرقمية للبطاقات والشحن وباقات الألعاب بطرق سريعة وآمنة بأسعار منافسة ومعالجة فورية.",
      image: "",
      order: 1,
      visible: true
    },
    {
      id: "mission",
      type: "text",
      title: "رسالتنا",
      content: "تمكين الأفراد والشركات من الوصول إلى كافة الخدمات والبطاقات الرقمية بسهولة، سرعة وأمان لا مثيل له.",
      image: "",
      order: 2,
      visible: true
    },
    {
      id: "vision",
      type: "text",
      title: "رؤيتنا",
      content: "أن نكون الخيار الأول والمنصة الرائدة والأكثر موثوقية في المنطقة لتوفير حلول الشحن الرقمي والخدمات الإلكترونية.",
      image: "",
      order: 3,
      visible: true
    },
    {
      id: "team",
      type: "team",
      title: "فريقنا المتميز",
      members: [
        { name: "أحمد علي", role: "المدير التنفيذي", image: "", bio: "خبرة تزيد عن 8 سنوات في إدارة المنصات الرقمية وخدمات الدفع." },
        { name: "سارة المحمود", role: "مديرة الدعم والعمليات", image: "", bio: "متخصصة في جودة الخدمة ودعم العملاء الفوري على مدار الساعة." }
      ],
      order: 4,
      visible: true
    },
    {
      id: "stats",
      type: "stats",
      title: "إحصائيات المنصة",
      statistics: [
        { label: "عميل سعيد", value: "+10,000" },
        { label: "طلب مكتمل", value: "+50,000" },
        { label: "سرعة التنفيذ", value: "فوري" },
        { label: "ساعات الدعم", value: "24/7" }
      ],
      order: 5,
      visible: true
    },
    {
      id: "contact",
      type: "contact",
      title: "تواصل معنا مباشرة",
      email: "support@shadx.com",
      phone: "+963 900 000 000",
      address: "دمشق، سوريا",
      order: 6,
      visible: true
    }
  ],
  style: {
    bg_color: "#1A1A1A",
    text_color: "#FFFFFF",
    title_color: "#C8A45C",
    section_bg: "#2D2D2D",
    border_radius: "16px",
    font_family: "Cairo"
  }
};

const handleGetPublicAboutConfig = async (_req: Request, res: Response, db: typeof legacyDb) => {
  try {
    const rows = await db.select().from(settingsTable);
    const map = new Map<string, any>();
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (row.key) {
          let val = row.value;
          if (typeof val === "string") {
            try { val = JSON.parse(val); } catch {}
          }
          map.set(row.key, val);
        }
      }
    }

    const config = map.get("about_us_config") || DEFAULT_ABOUT_US_CONFIG;
    const useLegacy = map.get("use_legacy_about_page") ?? false;

    res.json({
      config,
      use_legacy_about_page: Boolean(useLegacy === true || useLegacy === "true"),
      title: config?.title || DEFAULT_ABOUT_US_CONFIG.title,
      subtitle: config?.subtitle || DEFAULT_ABOUT_US_CONFIG.subtitle,
      sections: config?.sections || DEFAULT_ABOUT_US_CONFIG.sections,
      style: config?.style || DEFAULT_ABOUT_US_CONFIG.style
    });
  } catch (error) {
    res.json({
      config: DEFAULT_ABOUT_US_CONFIG,
      use_legacy_about_page: false,
      ...DEFAULT_ABOUT_US_CONFIG
    });
  }
};

handlers.set("/public/about-config", handleGetPublicAboutConfig);
handlers.set("/about-config", handleGetPublicAboutConfig);

const DEFAULT_DEPOSIT_PAGE_CONFIG = {
  title: "شحن الرصيد",
  subtitle: "اختر طريقة الدفع المناسبة وقم بشحن محفظتك بسهولة وأمان",
  sections: {
    header: { visible: true, title: "شحن الرصيد", description: "أضف رصيداً إلى محفظتك واستمتع بخدماتنا" },
    payment_methods: { visible: true, title: "طرق الدفع المتاحة", description: "اختر طريقة الدفع المناسبة لك" },
    amounts: { visible: true, title: "المبالغ المقترحة", description: "اختر المبلغ الذي ترغب في شحنه", suggested_amounts: [10, 25, 50, 100, 250, 500] },
    custom_amount: { visible: true, label: "مبلغ مخصص", placeholder: "أدخل المبلغ الذي ترغب في شحنه", min: 1, max: 10000, currency: "USD" },
    instructions: {
      visible: true,
      title: "تعليمات الشحن",
      content: "يرجى اتباع التعليمات التالية لإتمام عملية الشحن بنجاح...",
      steps: [
        "اختر طريقة الدفع المناسبة",
        "أدخل المبلغ الذي ترغب في شحنه",
        "اتبع التعليمات الخاصة بطريقة الدفع المختارة",
        "تأكد من إدخال البيانات بشكل صحيح"
      ]
    }
  },
  payment_methods_list: [
    {
      id: "sham_cash",
      name: "شام كاش",
      icon: "Landmark",
      description: "الدفع عبر محفظة شام كاش",
      active: true,
      order: 1,
      fields: [
        { label: "رقم المحفظة", type: "text", required: true, placeholder: "أدخل رقم محفظة شام كاش" }
      ]
    },
    {
      id: "syriatel_cash",
      name: "سيريتل كاش",
      icon: "Smartphone",
      description: "الدفع عبر خدمة سيريتل كاش",
      active: true,
      order: 2,
      fields: [
        { label: "رقم الهاتف", type: "text", required: true, placeholder: "أدخل رقم هاتفك" }
      ]
    },
    {
      id: "bank_transfer",
      name: "تحويل بنكي",
      icon: "Landmark",
      description: "التحويل البنكي المباشر",
      active: true,
      order: 3,
      fields: [
        { label: "اسم البنك", type: "text", required: true, placeholder: "اسم البنك" },
        { label: "رقم الحساب", type: "text", required: true, placeholder: "رقم الحساب" },
        { label: "اسم المستفيد", type: "text", required: true, placeholder: "اسم المستفيد" }
      ]
    }
  ],
  styles: {
    bg_color: "#1A1A1A",
    text_color: "#FFFFFF",
    title_color: "#C8A45C",
    card_bg: "#2D2D2D",
    card_border: "#C8A45C/20",
    input_bg: "#3D3D3D",
    input_text: "#FFFFFF",
    input_border: "#4B5563",
    input_focus_border: "#C8A45C",
    button_bg: "#C8A45C",
    button_text: "#1A1A1A",
    button_hover: "#B8954A",
    border_radius: "16px",
    font_family: "Cairo",
    amount_button_bg: "#2D2D2D",
    amount_button_text: "#C8A45C",
    amount_button_active_bg: "#C8A45C",
    amount_button_active_text: "#1A1A1A"
  }
};

const handleGetPublicDepositConfig = async (_req: Request, res: Response, db: typeof legacyDb) => {
  try {
    const rows = await db.select().from(settingsTable);
    const map = new Map<string, any>();
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (row.key) {
          let val = row.value;
          if (typeof val === "string") {
            try { val = JSON.parse(val); } catch {}
          }
          map.set(row.key, val);
        }
      }
    }

    const config = map.get("deposit_page_config") || DEFAULT_DEPOSIT_PAGE_CONFIG;
    const useLegacy = map.get("use_legacy_deposit_page") ?? false;

    res.json({
      config,
      use_legacy_deposit_page: Boolean(useLegacy === true || useLegacy === "true"),
      title: config?.title || DEFAULT_DEPOSIT_PAGE_CONFIG.title,
      subtitle: config?.subtitle || DEFAULT_DEPOSIT_PAGE_CONFIG.subtitle,
      sections: config?.sections || DEFAULT_DEPOSIT_PAGE_CONFIG.sections,
      payment_methods_list: config?.payment_methods_list || DEFAULT_DEPOSIT_PAGE_CONFIG.payment_methods_list,
      styles: config?.styles || DEFAULT_DEPOSIT_PAGE_CONFIG.styles
    });
  } catch (error) {
    res.json({
      config: DEFAULT_DEPOSIT_PAGE_CONFIG,
      use_legacy_deposit_page: false,
      ...DEFAULT_DEPOSIT_PAGE_CONFIG
    });
  }
};

handlers.set("/public/deposit-config", handleGetPublicDepositConfig);
handlers.set("/deposit-config", handleGetPublicDepositConfig);

export default catalogRouter((req, res, handler) => handler(req, res, legacyDb));
