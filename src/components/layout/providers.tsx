"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useThemeStore } from "@/store/theme.store";
import { endSessionIfBrowserWasClosed } from "@/lib/session";

function ThemeApplier() {
  const { theme } = useThemeStore();
  useEffect(() => {
    document.body.className = theme;
  }, [theme]);
  return null;
}

function SessionCheck() {
  useEffect(() => { endSessionIfBrowserWasClosed(); }, []);
  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 60 * 1000, retry: 1 } },
  }));

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeApplier />
      <SessionCheck />
      {children}
    </QueryClientProvider>
  );
}