"use client";

// Microsoft sign-in pop-up returns here (OneDrive / SharePoint picker on the
// Document Tracker). MSAL's redirect bridge hands the result back to the
// LogicMate tab that opened the pop-up; this window then closes itself.
// Register this exact URL as a Single-page application redirect URI in the
// Microsoft app (docs/integrations/microsoft-onedrive-sharepoint-setup.md).

import { useEffect, useState } from "react";

export default function MicrosoftPopupPage() {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    import("@azure/msal-browser/redirect-bridge")
      .then((m) => m.broadcastResponseToMainFrame())
      .catch(() => setFailed(true));
  }, []);
  return (
    <div style={{ fontFamily: "system-ui, sans-serif", padding: 32, textAlign: "center", color: "#444" }}>
      {failed ? "Microsoft sign-in didn't finish. Close this window and try again." : "Signing you in to Microsoft…"}
    </div>
  );
}
