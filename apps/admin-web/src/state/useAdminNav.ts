import { useState } from "react";

export function useAdminNav() {
  const [active, setActive] = useState("home");
  return { active, setActive };
}
