import { useCallback, useEffect, useReducer } from "react";

import { fetchAgentAccountContexts } from "../api/agency.js";
import {
  agentAccountReducer,
  createAgentAccountState,
} from "../utils/agentAccountContext.js";
import { getApiErrorKey } from "../utils/localizedError.js";

export function shouldLoadAgentAccountContexts(userRole) {
  return userRole === "agent";
}

export function useAgentAccountContext({ enabled = true } = {}) {
  const [state, dispatch] = useReducer(
    agentAccountReducer,
    undefined,
    createAgentAccountState,
  );

  useEffect(() => {
    if (!enabled) {
      dispatch({ type: "disable" });
      return undefined;
    }

    let active = true;

    fetchAgentAccountContexts().then(
      (payload) => {
        if (active) dispatch({ type: "load-success", payload });
      },
      (error) => {
        if (active) {
          dispatch({
            type: "load-failure",
            error,
            errorKey: getApiErrorKey(error),
          });
        }
      },
    );

    return () => {
      active = false;
    };
  }, [enabled]);

  const selectAccount = useCallback((accountId) => {
    dispatch({ type: "select", accountId });
  }, []);

  const setAccountData = useCallback((key, value, revision) => {
    dispatch({ type: "set-scoped-data", key, value, revision });
  }, []);

  const selectedAccount =
    state.accounts.find((account) => account._id === state.selectedAccountId) ||
    null;

  return {
    ...state,
    selectedAccount,
    selectAccount,
    setAccountData,
  };
}
