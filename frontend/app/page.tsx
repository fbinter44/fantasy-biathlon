"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useSeason } from "@/context/SeasonContext";
import { homePath } from "@/lib/home";

export default function Home() {
  const { user, loading } = useAuth();
  const { isOffSeason } = useSeason();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    router.push(user ? homePath(isOffSeason) : "/login");
  }, [user, loading, router, isOffSeason]);

  return <div>Chargement...</div>;
}
