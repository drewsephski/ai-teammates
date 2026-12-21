import { cookies } from "next/headers"
import { auth } from "@clerk/nextjs/server"

import { AppSidebar } from "@/components/app-sidebar"
import { Snowfall } from "@/components/snowfall"
import { SessionKeeper } from "@/components/session-keeper"
import { ComputerResumeProvider } from "@/components/computer-resume-provider"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { ScrollArea } from "@/components/ui/scroll-area"
import { readSidebarWidth } from "@/lib/sidebar-width"

export default async function DashboardLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  // The sidebar loads the user's chats, so signed-out visitors go to sign-in first
  const { sessionId } = await auth.protect()

  // SidebarProvider writes this cookie on every toggle
  const cookieStore = await cookies()
  const defaultOpen = cookieStore.get("sidebar_state")?.value !== "false"
  const defaultWidth = readSidebarWidth(cookieStore.get("sidebar_width")?.value)

  return (
    <SidebarProvider
      defaultOpen={defaultOpen}
      defaultWidth={defaultWidth}
      className="app-shell"
    >
      <SessionKeeper />
      <AppSidebar />
      <SidebarInset className="isolate h-svh min-w-0 overflow-hidden bg-card">
        <Snowfall />
        <ScrollArea className="h-full">
          <ComputerResumeProvider key={sessionId}>
            {children}
          </ComputerResumeProvider>
        </ScrollArea>
      </SidebarInset>
    </SidebarProvider>
  )
}
