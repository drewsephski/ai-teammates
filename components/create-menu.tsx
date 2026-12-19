"use client"

import { useState } from "react"
import { PlusIcon, UsersIcon, WandSparklesIcon } from "lucide-react"

import { useCreateBot } from "@/components/create-bot-button"
import { SetupDialog } from "@/components/quick-setup/workspace"
import { GroupChatDialog } from "@/components/group-chat-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { Bot } from "@/db/schema"

function CreateMenu({ bots }: { bots: Pick<Bot, "id" | "name" | "avatar">[] }) {
  const [setupOpen, setSetupOpen] = useState(false)
  const [groupChatDialogOpen, setGroupChatDialogOpen] = useState(false)
  const { create, pending } = useCreateBot()

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon" aria-label="Create" />}
        >
          <PlusIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem
            disabled={pending}
            onClick={() => setSetupOpen(true)}
          >
            <WandSparklesIcon />
            Set up a bot for me
          </DropdownMenuItem>
          <DropdownMenuItem disabled={pending} onClick={create}>
            <PlusIcon />
            Start from scratch
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setGroupChatDialogOpen(true)}>
            <UsersIcon />
            Create group chat
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <SetupDialog open={setupOpen} onOpenChange={setSetupOpen} />
      <GroupChatDialog
        bots={bots}
        open={groupChatDialogOpen}
        onOpenChange={setGroupChatDialogOpen}
      />
    </>
  )
}

export { CreateMenu }
