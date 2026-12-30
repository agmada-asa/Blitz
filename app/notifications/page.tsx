/** Presents work in progress and recent results on the Notifications page. */

import { NotificationCenter } from "@/components/notifications/notification-center"
import { PageContainer } from "@/components/page-container"

/** Renders the notification center route. */
export default function NotificationsPage() {
  return (
    <PageContainer topmost>
      <NotificationCenter />
    </PageContainer>
  )
}
