import React, { createContext, useContext } from "react";
import { useAuthorityData } from "../../v2/rooms/authority/useAuthorityData";

type AuthorityLiveData = ReturnType<typeof useAuthorityData>;
const AuthorityLiveContext = createContext<AuthorityLiveData | null>(null);

/** One read of the authority data for the whole page, so its groups do not each poll the server. */
export function AuthorityLive({ children }: { children: React.ReactNode }) {
  const data = useAuthorityData();
  return <AuthorityLiveContext.Provider value={data}>{children}</AuthorityLiveContext.Provider>;
}

export function useAuthorityLive(): AuthorityLiveData {
  const data = useContext(AuthorityLiveContext);
  if (!data) throw new Error("AuthorityLive is missing around this group");
  return data;
}
