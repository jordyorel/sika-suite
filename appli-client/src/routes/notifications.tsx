import { createFileRoute, Link } from "@tanstack/react-router";
import { Bell, CheckCheck, Ticket } from "lucide-react";
import { useStore } from "@/lib/store";
import { TopBar, WithNav } from "@/components/sika";
import { seo } from "@/lib/seo";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/notifications")({
  head: () => seo("Notifications", "Vos réservations, promotions et rappels SIKA."),
  component: NotificationsPage,
});

function NotificationsPage() {
  const { notifications, markNotificationRead, markAllNotificationsRead } = useStore();
  const unread = notifications.filter((item) => !item.read).length;
  return (
    <WithNav>
      <TopBar title="Notifications" />
      <div className="flex items-center justify-between px-4 py-3">
        <span className="text-sm text-muted-foreground">{unread} non lue(s)</span>
        <button type="button" onClick={markAllNotificationsRead} disabled={!unread} className="flex items-center gap-1 text-xs font-bold text-primary disabled:opacity-40"><CheckCheck className="size-4" /> Tout marquer comme lu</button>
      </div>
      {notifications.length === 0 ? (
        <div className="px-8 py-16 text-center"><Bell className="mx-auto size-10 text-muted-foreground" /><h2 className="mt-3 font-extrabold">Aucune notification</h2><p className="mt-1 text-sm text-muted-foreground">Les confirmations de commandes, billets et réservations apparaîtront ici.</p></div>
      ) : (
        <ul className="space-y-2 px-4">
          {notifications.map((item) => (
            <li key={item.id}>
              <button type="button" onClick={() => markNotificationRead(item.id)} className={cn("grid w-full grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-2xl border p-4 text-left", item.read ? "border-border/60 bg-card" : "border-primary/30 bg-primary/5")}>
                <span className={cn("flex size-10 items-center justify-center rounded-xl", item.read ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary")}><Bell className="size-5" /></span>
                <span className="min-w-0"><span className="flex items-center justify-between gap-2"><span className="font-bold">{item.title}</span>{!item.read ? <span className="size-2 shrink-0 rounded-full bg-primary" /> : null}</span><span className="mt-1 block text-sm text-muted-foreground">{item.text}</span><span className="mt-2 block text-[10px] text-muted-foreground">{new Date(item.createdAt).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </WithNav>
  );
}
