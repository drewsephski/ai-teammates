"use client"

import { createBooleanPreference } from "./boolean-preference"

export const { useValue: useTooltipsDisabled, set: setTooltipsDisabled } =
  createBooleanPreference("krafty-tooltips-disabled")
