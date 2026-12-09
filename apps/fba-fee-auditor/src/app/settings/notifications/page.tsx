import { Bell } from "lucide-react";
import { NotificationSettings } from "@/components/NotificationSettings";
import { MeasurementAlerts } from "@/components/MeasurementAlerts";

export default function NotificationSettingsPage() {
  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <header className="mb-8">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Bell className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Notifications</h1>
            <p className="text-sm text-muted-foreground">
              Get emailed when Amazon re-measures a product, or when a SKU crosses a threshold.
            </p>
          </div>
        </div>
      </header>
      <MeasurementAlerts />
      <NotificationSettings />
    </main>
  );
}
