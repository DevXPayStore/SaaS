import { Router, type IRouter, type Request, type Response } from "express";
import { db, notificationsTable } from "@workspace/db";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { getCurrentUserOptional } from "../lib/currentUser.js";
import { createInternalNotification } from "../lib/notifications.js";
import { requireAdmin } from "../lib/adminAuth.js";

const router: IRouter = Router();

// GET /notifications & GET /me/notifications - User notifications list
async function handleGetNotifications(req: Request, res: Response) {
  try {
    let currentUserId: number | null = null;
    let isVip = false;
    const user = await getCurrentUserOptional(req);
    if (user?.id) {
      currentUserId = user.id;
      if (Number(user.vipLevel || 1) > 1) isVip = true;
    }

    const limit = Math.min(Number(req.query.limit) || 50, 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);

    let rows;
    if (currentUserId) {
      rows = await db
        .select()
        .from(notificationsTable)
        .where(
          isVip
            ? or(
                eq(notificationsTable.targetType, "all"),
                eq(notificationsTable.targetType, "vip"),
                eq(notificationsTable.targetUserId, currentUserId)
              )
            : or(
                eq(notificationsTable.targetType, "all"),
                eq(notificationsTable.targetUserId, currentUserId)
              )
        )
        .orderBy(desc(notificationsTable.createdAt))
        .limit(limit)
        .offset(offset);
    } else {
      rows = await db
        .select()
        .from(notificationsTable)
        .where(eq(notificationsTable.targetType, "all"))
        .orderBy(desc(notificationsTable.createdAt))
        .limit(limit)
        .offset(offset);
    }

    res.json(rows);
  } catch (error: any) {
    console.error("Fetch notifications error:", error);
    res.json([]);
  }
}

router.get("/notifications", handleGetNotifications);
router.get("/me/notifications", handleGetNotifications);

// GET /me/notifications/unread-count & GET /notifications/unread-count
async function handleGetUnreadCount(req: Request, res: Response) {
  try {
    const user = await getCurrentUserOptional(req);
    if (!user?.id) {
      return void res.json({ count: 0 });
    }

    const currentUserId = user.id;
    const isVip = Number(user.vipLevel || 1) > 1;

    const [result] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.isRead, false),
          isVip
            ? or(
                eq(notificationsTable.targetType, "all"),
                eq(notificationsTable.targetType, "vip"),
                eq(notificationsTable.targetUserId, currentUserId)
              )
            : or(
                eq(notificationsTable.targetType, "all"),
                eq(notificationsTable.targetUserId, currentUserId)
              )
        )
      );

    res.json({ count: result?.count || 0 });
  } catch (error: any) {
    console.error("Fetch unread notifications count error:", error);
    res.json({ count: 0 });
  }
}

router.get("/me/notifications/unread-count", handleGetUnreadCount);
router.get("/notifications/unread-count", handleGetUnreadCount);

// PATCH /me/notifications/:id/read & PATCH /notifications/:id/read
async function handleMarkAsRead(req: Request, res: Response) {
  try {
    const user = await getCurrentUserOptional(req);
    if (!user?.id) {
      return void res.status(401).json({ error: "يجب تسجيل الدخول أولاً" });
    }

    const id = Number(req.params.id);
    if (isNaN(id) || id <= 0) {
      return void res.status(400).json({ error: "معرف الإشعار غير صالح" });
    }

    const [updated] = await db
      .update(notificationsTable)
      .set({
        isRead: true,
        readAt: new Date(),
      })
      .where(
        and(
          eq(notificationsTable.id, id),
          or(
            eq(notificationsTable.targetUserId, user.id),
            eq(notificationsTable.targetType, "all"),
            eq(notificationsTable.targetType, "vip")
          )
        )
      )
      .returning();

    res.json({ ok: true, notification: updated });
  } catch (error: any) {
    if (error?.statusCode === 401) {
      return void res.status(401).json({ error: "يجب تسجيل الدخول أولاً" });
    }
    console.error("Mark notification as read error:", error);
    res.status(500).json({ error: error.message || "فشل تحديد الإشعار كمقروء" });
  }
}

router.patch("/me/notifications/:id/read", handleMarkAsRead);
router.patch("/notifications/:id/read", handleMarkAsRead);

// PATCH /me/notifications/read-all & PATCH /notifications/read-all
async function handleMarkAllAsRead(req: Request, res: Response) {
  try {
    const user = await getCurrentUserOptional(req);
    if (!user?.id) {
      return void res.status(401).json({ error: "يجب تسجيل الدخول أولاً" });
    }

    const currentUserId = user.id;
    const isVip = Number(user.vipLevel || 1) > 1;

    await db
      .update(notificationsTable)
      .set({
        isRead: true,
        readAt: new Date(),
      })
      .where(
        and(
          eq(notificationsTable.isRead, false),
          isVip
            ? or(
                eq(notificationsTable.targetType, "all"),
                eq(notificationsTable.targetType, "vip"),
                eq(notificationsTable.targetUserId, currentUserId)
              )
            : or(
                eq(notificationsTable.targetType, "all"),
                eq(notificationsTable.targetUserId, currentUserId)
              )
        )
      );

    res.json({ ok: true, message: "تم تحديد جميع الإشعارات كمقروءة" });
  } catch (error: any) {
    if (error?.statusCode === 401) {
      return void res.status(401).json({ error: "يجب تسجيل الدخول أولاً" });
    }
    console.error("Mark all notifications as read error:", error);
    res.status(500).json({ error: error.message || "فشل تحديث حالة الإشعارات" });
  }
}

router.patch("/me/notifications/read-all", handleMarkAllAsRead);
router.patch("/notifications/read-all", handleMarkAllAsRead);

// DELETE /me/notifications/:id & DELETE /notifications/:id
async function handleDeleteNotification(req: Request, res: Response) {
  try {
    const user = await getCurrentUserOptional(req);
    if (!user?.id) {
      return void res.status(401).json({ error: "يجب تسجيل الدخول أولاً" });
    }

    const id = Number(req.params.id);
    if (isNaN(id) || id <= 0) {
      return void res.status(400).json({ error: "معرف الإشعار غير صالح" });
    }

    await db
      .delete(notificationsTable)
      .where(
        and(
          eq(notificationsTable.id, id),
          eq(notificationsTable.targetUserId, user.id)
        )
      );
    res.json({ ok: true, message: "تم حذف الإشعار بنجاح" });
  } catch (error: any) {
    if (error?.statusCode === 401) {
      return void res.status(401).json({ error: "يجب تسجيل الدخول أولاً" });
    }
    console.error("Delete notification error:", error);
    res.status(500).json({ error: error.message || "فشل حذف الإشعار" });
  }
}

router.delete("/me/notifications/:id", handleDeleteNotification);
router.delete("/notifications/:id", handleDeleteNotification);

// DELETE /me/notifications/delete-all & DELETE /notifications/delete-all
async function handleDeleteAllNotifications(req: Request, res: Response) {
  try {
    const user = await getCurrentUserOptional(req);
    if (!user?.id) {
      return void res.status(401).json({ error: "يجب تسجيل الدخول أولاً" });
    }

    const currentUserId = user.id;
    await db
      .delete(notificationsTable)
      .where(eq(notificationsTable.targetUserId, currentUserId));

    res.json({ ok: true, message: "تم حذف جميع إشعاراتك بنجاح" });
  } catch (error: any) {
    if (error?.statusCode === 401) {
      return void res.status(401).json({ error: "يجب تسجيل الدخول أولاً" });
    }
    console.error("Delete all notifications error:", error);
    res.status(500).json({ error: error.message || "فشل حذف الإشعارات" });
  }
}

router.delete("/me/notifications/delete-all", handleDeleteAllNotifications);
router.delete("/notifications/delete-all", handleDeleteAllNotifications);

// POST /notifications - Create notification endpoint (Admin Only)
router.post("/notifications", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { targetType, targetUserId, title, content } = req.body;
    if (!content || typeof content !== "string" || !content.trim()) {
      return void res.status(400).json({ error: "محتوى الإشعار مطلوب" });
    }

    const row = await createInternalNotification({
      targetType: targetType || "all",
      targetUserId: targetUserId ? Number(targetUserId) : null,
      title: title || "إشعار من النظام",
      content: content.trim(),
    });

    if (!row) {
      return void res.status(500).json({ error: "تعذر حفظ الإشعار" });
    }

    res.json(row);
  } catch (error: any) {
    console.error("Create notification error:", error);
    res.status(500).json({ error: error.message || "فشل إنشاء الإشعار" });
  }
});

export default router;
