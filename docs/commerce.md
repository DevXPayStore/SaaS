# المرحلة 6.3 — عمليات المتجر المعزولة

وضع تجريبي لخادم API مستقل. استخدم نسخة اختبار مهيأة وفق [تعليمات العزل](tenancy.md)، وأعد تشغيل الترحيل المحدّث لإضافة قيد مرجع التحويل اليدوي. يتطلب الوضع وجود مشغّل wallet_balance_change من مرحلة المحفظة. استخدم STORE_MODE=commerce مع إعدادات الهوية وSTORE_JWT_SECRET ودور PostgreSQL منفصل. لا تشغّل خادم المتجر الواحد على النسخة المرحّلة.

## حساب الويب

امنح shadow_commerce صلاحيات الكتالوج والهوية المذكورة في تعليمات العزل ثم أضف المنح أدناه. تحقق من أسماء التسلسلات أولًا. لا تمنح هذا الحساب مفاتيح المزوّدين ولا عضوية دور المزامنة.

```sql
GRANT SELECT ON store_capabilities,wallet_entries,orders,deposits,payment_methods,vip_memberships,notifications TO shadow_commerce;
GRANT SELECT(id,name,active,provider_type) ON providers TO shadow_commerce;
GRANT UPDATE(balance_usd,total_spent,vip_level) ON users TO shadow_commerce;
GRANT INSERT ON orders,deposits,notifications TO shadow_commerce;
GRANT UPDATE(status,meta,provider_order_id) ON orders TO shadow_commerce;
GRANT UPDATE(status,approved_at) ON deposits TO shadow_commerce;
GRANT USAGE ON SEQUENCE orders_id_seq,deposits_id_seq,notifications_id_seq TO shadow_commerce;
```

## المسارات

كل المسارات تبدأ بـ /api وتحتاج جلسة من النطاق نفسه. استخدم JSON في طلبات الكتابة.

| المسار | النتيجة |
|---|---|
| GET /wallet | الرصيد بالدولار والليرة، مستوى VIP وآخر 100 حركة للعميل |
| GET /notifications | آخر 100 إشعار شخصي مرسل |
| GET /payment-methods | طرق التحويل اليدوي النشطة المتاحة |
| GET /orders وGET /deposits | آخر 100 سجل للعميل من كل نوع |
| POST /deposits | طلب إيداع يدوي معلّق. أرسل currency بقيمة USD وamountUsd وmethod وtransactionId |
| POST /orders | شراء منتج يدوي. أرسل productId وquantity ومعرّفًا واحدًا عند الحاجة في userIdentifier |
| GET /admin/orders وGET /admin/deposits | آخر 100 سجل في المتجر بإذن القسم المعني |
| POST /admin/orders/:id/status | يحتاج إذن الطلبات وقيمة status تساوي accept أو reject |
| POST /admin/deposits/:id/status | يحتاج إذن الإيداعات وقيمة status تساوي approved أو rejected |
| GET /admin/providers | بيانات تعريفية دون مفاتيح بإذن المزوّدين |

ولّد Idempotency-Key عشوائيًا لكل شراء مقصود وأعد استخدامه عند إعادة المحاولة. يقبل 8 إلى 100 حرف إنجليزي أو رقم أو شرطة أو شرطة سفلية. اختلاف المعطيات مع المفتاح نفسه يعيد 409. الخادم يحسب التكلفة والسعر والخصم الثابت من بيانات المتجر ولا يقبل سعرًا من العميل. لا تؤهل الطلبات المعلقة لترقية VIP. الرفض يعيد الخصم عند وجود قيد شراء مطابق.

يلزم التحقق اليدوي من وصول التحويل ومطابقة قيمته قبل الاعتماد. لا يثبت المرجع صحة الدفع. يمنع الفهرس تكرار المرجع للطريقة نفسها داخل المتجر حتى عند رفض الطلب. طرق التحقق الآلي وإرسال طلبات جديدة إلى المزوّدين والمنتجات ذات حقول الإدخال المتعددة خارج نطاق هذا الإصدار.

## مهمة المزامنة

يشغّل المجدول الموثوق الأمر `pnpm --dir artifacts/api-server run sync:store` مرة واحدة لكل طلب مزوّد معلّق ومربوط مسبقًا. اضبط DATABASE_URL لدور مستقل، وSTORE_ID وPROVIDER_ID وORDER_ID وPROVIDER_ORIGIN من إعدادات التشغيل الموثوقة. العنوان أصل HTTPS بلا مسار أو شرطة نهائية ويجب أن يطابق api_url المسجّل. لا تمرّر مفتاح المزوّد في سطر الأوامر. احصر الخروج الشبكي في العناوين المعتمدة.

```sql
GRANT USAGE ON SCHEMA public TO shadow_sync;
GRANT SELECT ON stores,orders,products,vip_memberships,wallet_entries TO shadow_sync;
GRANT SELECT(id,balance_usd,total_spent,vip_level) ON users TO shadow_sync;
GRANT SELECT(id,active,provider_type,api_url,api_key) ON providers TO shadow_sync;
GRANT UPDATE(balance_usd,total_spent,vip_level) ON users TO shadow_sync;
GRANT UPDATE(status,meta,provider_order_id) ON orders TO shadow_sync;
GRANT INSERT ON wallet_entries,notifications TO shadow_sync;
GRANT USAGE ON SEQUENCE wallet_entries_id_seq,notifications_id_seq TO shadow_sync;
```

تفحص المهمة طلبات Mersal المتوافقة التي تحمل رقم مزوّد وقيد شراء مطابقًا. تُنفّذ مكالمة التحقق خارج المعاملة ثم يعاد فحص المتجر والمزوّد والمرجع قبل التسوية. تعني pending نتيجة غير حاسمة، وتعني skipped عدم تطابق شروط المعالجة. تبقى الأخطاء دون اعتماد أو استرداد تلقائي. لم يُثبّت مجدول ولم يُستخدم مزوّد فعلي.

## الاختبار

شغّل test:tenancy وفق تعليمات العزل. يشمل الاختبار خمس محاولات متزامنة لاعتماد الإيداع والشراء والرد، ورفض الوصول من متجر آخر، ومطابقة الرصيد وترقية VIP، وتبديل دور الاتصال لفحص المزامنة بردود محاكية. لم تتغير واجهات المتصفح في هذه المرحلة.

## واجهات المرحلة 8

عند ترقية نسخة مرحّلة طبّق [ملف المنح الكامل](../lib/db/tenancy/commerce-grants.sql) في قاعدة مخصصة لدور shadow_commerce. تشمل المنح الجديدة إنشاء الأقسام والحزم وطرق الدفع اليدوية وسجلات المزوّدين وتعديل توفرها، وحفظ هوية المتجر. استخدم نسخة احتياطية واختبر إلغاء الصلاحيات قبل الإطلاق. التثبيت الجديد في deploy يطبق هذا الملف تلقائيًا.

في وضع commerce يقدم الخادم الواجهة من مجلد tenant على / والإدارة على /admin/ بنفس النطاق. تُقرأ الهوية من /api/shop. تُحفظ بيانات العلامة في settings بالمفتاح shop_brand ويحدد الخادم المتجر من سياق الطلب. لا تُخزن كلمة المرور أو رمز الجلسة في الواجهة. مفتاح إعادة محاولة الشراء في sessionStorage يخص الطلب المعلق ويُزال بعد النجاح. الصور روابط HTTPS خارجية، استخدم مضيف صور موثوقًا.

تعتمد صلاحيات المسارات على أسماء الأقسام في adminSections.ts. إدارة الطلبات والإيداعات والموظفين في المتجر مستقلة عن حساب مالك المنصة. لا تسجّل مفاتيح مزوّدين في حقول الأسماء. واجهة المزوّدين هنا سجل محلي فقط. لا تشغّل التطبيق الفردي أو مهام المزوّدين القديمة على هذه القاعدة.
