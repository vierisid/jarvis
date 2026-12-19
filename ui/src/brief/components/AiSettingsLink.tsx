import React from "react";
import { briefHref } from "../navigation/destinations";

/** The one link from "an AI provider is needed" notices to where it is set (Settings, AI model). */
export function AiSettingsLink() {
  return <a data-provider-settings href={briefHref(window.location.href, { room: "ai", selection: {} })}>Open AI settings</a>;
}
