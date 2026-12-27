import { useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  acceptAgencyInvitation,
  changeAgencyMemberRole,
  createAgency,
  createAgencyInvitation,
  fetchAgencyMembers,
  fetchAgencyOverview,
  fetchMyInvitations,
  removeAgencyMember,
  reassignPropertyContact,
  revokeAgencyInvitation,
} from "../api/agency.js";
import { useLanguage } from "../context/useLanguage.js";
import { agencyWorkspaceCapabilities, isAgencyWorkspaceContextCurrent } from "../utils/agencyWorkspace.js";
import { getApiErrorMessage } from "../utils/localizedError.js";
import AgentSubscriptionPanel from "./AgentSubscriptionPanel.jsx";

function formattedDate(value, language) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat(language === "en" ? "en-US" : "so-SO", { dateStyle: "medium" }).format(date);
}

export default function AgencyWorkspace({
  account,
  accountId,
  revision,
  properties = [],
  accounts = [],
  onAccountContextChanged,
  onPropertiesChanged,
}) {
  const { language, t } = useLanguage();
  const { isAgency, isOwner } = agencyWorkspaceCapabilities(account, accountId);
  const agencyId = isAgency ? accountId : null;
  const [state, setState] = useState({ status: "idle" });
  const [action, setAction] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const contextRef = useRef({ accountId: agencyId, revision });
  const generationRef = useRef(0);
  const actionLockRef = useRef(false);
  const hasAgencyContext = accounts.some((item) => item.type === "agency" && item.status === "active");

  useLayoutEffect(() => {
    contextRef.current = { accountId: agencyId, revision };
    actionLockRef.current = false;
  }, [agencyId, revision]);

  const loadWorkspace = async (snapshot = { accountId: agencyId, revision }) => {
    const generation = ++generationRef.current;
    setState({ status: "loading", ...snapshot });
    const [invitationsResult, overviewResult, membersResult] = await Promise.allSettled([
      fetchMyInvitations(),
      snapshot.accountId ? fetchAgencyOverview(snapshot.accountId) : Promise.resolve(null),
      snapshot.accountId ? fetchAgencyMembers(snapshot.accountId) : Promise.resolve(null),
    ]);
    if (generationRef.current !== generation || !isAgencyWorkspaceContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) return { status: "stale" };
    if (invitationsResult.status === "rejected") {
      setState({ status: "error", resource: "invitations", error: invitationsResult.reason, ...snapshot });
      return { status: "error", error: invitationsResult.reason };
    }
    if (overviewResult.status === "rejected" || membersResult.status === "rejected") {
      const error = overviewResult.status === "rejected" ? overviewResult.reason : membersResult.reason;
      setState({ status: "error", resource: "agency", error, invitations: invitationsResult.value?.invitations || [], ...snapshot });
      return { status: "error", error };
    }
    setState({
      status: "ready",
      invitations: Array.isArray(invitationsResult.value?.invitations) ? invitationsResult.value.invitations : [],
      overview: overviewResult.value,
      members: Array.isArray(membersResult.value?.members) ? membersResult.value.members : [],
      ...snapshot,
    });
    return { status: "ready" };
  };

  useEffect(() => {
    let active = true;
    const generation = ++generationRef.current;
    const snapshot = { accountId: agencyId, revision };
    const isCurrent = () => active && generationRef.current === generation &&
      isAgencyWorkspaceContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision);
    Promise.allSettled([
      fetchMyInvitations(),
      snapshot.accountId ? fetchAgencyOverview(snapshot.accountId) : Promise.resolve(null),
      snapshot.accountId ? fetchAgencyMembers(snapshot.accountId) : Promise.resolve(null),
    ]).then(([invitationsResult, overviewResult, membersResult]) => {
      if (!isCurrent()) return;
      if (invitationsResult.status === "rejected") {
        setState({ status: "error", resource: "invitations", error: invitationsResult.reason, ...snapshot });
      } else if (overviewResult.status === "rejected" || membersResult.status === "rejected") {
        setState({
          status: "error",
          resource: "agency",
          error: overviewResult.status === "rejected" ? overviewResult.reason : membersResult.reason,
          invitations: invitationsResult.value?.invitations || [],
          ...snapshot,
        });
      } else {
        setState({
          status: "ready",
          invitations: Array.isArray(invitationsResult.value?.invitations) ? invitationsResult.value.invitations : [],
          overview: overviewResult.value,
          members: Array.isArray(membersResult.value?.members) ? membersResult.value.members : [],
          ...snapshot,
        });
      }
    });
    return () => {
      active = false;
      if (generationRef.current === generation) generationRef.current += 1;
    };
  }, [agencyId, revision]);

  const scoped = state.accountId === agencyId && state.revision === revision;
  const visibleState = scoped ? state : { status: "loading" };

  const runAction = async (label, work) => {
    if (actionLockRef.current || !isAgencyWorkspaceContextCurrent(contextRef.current, agencyId, revision)) return;
    actionLockRef.current = true;
    const snapshot = { accountId: agencyId, revision };
    setAction({ label, ...snapshot });
    setFeedback(null);
    try {
      await work();
      if (!isAgencyWorkspaceContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) return;
      const refreshResult = await loadWorkspace(snapshot);
      if (refreshResult.status === "ready") setFeedback({ type: "success", textKey: "agencyWorkspace.actionSucceeded", ...snapshot });
      else if (refreshResult.status !== "stale") setFeedback({ type: "success-refresh-error", error: refreshResult.error, ...snapshot });
    } catch (error) {
      if (isAgencyWorkspaceContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) {
        setFeedback({ type: "error", error, ...snapshot });
      }
    } finally {
      actionLockRef.current = false;
      if (isAgencyWorkspaceContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) setAction(null);
    }
  };

  const handleCreateAgency = async (event) => {
    event.preventDefault();
    if (actionLockRef.current || !isAgencyWorkspaceContextCurrent(contextRef.current, agencyId, revision)) return;
    if (name.trim().length < 2 || name.trim().length > 120) {
      setFeedback({ type: "local-error", textKey: "agencyWorkspace.invalidName", accountId: agencyId, revision });
      return;
    }
    const snapshot = { accountId: agencyId, revision };
    actionLockRef.current = true;
    setAction({ label: "create-agency", ...snapshot });
    let created = false;
    try {
      const result = await createAgency(name.trim());
      created = true;
      if (!isAgencyWorkspaceContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) return;
      const createdId = result?.account?._id;
      setName("");
      if (createdId) await onAccountContextChanged?.(String(createdId));
      setFeedback({ type: "success", textKey: "agencyWorkspace.agencyCreated", ...snapshot });
    } catch (error) {
      if (isAgencyWorkspaceContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) setFeedback({ type: created ? "success-refresh-error" : "error", error, ...snapshot });
    } finally {
      actionLockRef.current = false;
      if (isAgencyWorkspaceContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) setAction(null);
    }
  };

  const actionForContext = action?.accountId === agencyId && action?.revision === revision ? action : null;
  const confirmationForContext = confirmation?.accountId === agencyId && confirmation?.revision === revision ? confirmation : null;
  const feedbackForContext = !feedback?.accountId || (feedback.accountId === agencyId && feedback.revision === revision)
    ? feedback
    : null;
  const agencyPlan = account?.effectivePlan === "agency" || visibleState.overview?.account?.effectivePlan === "agency";
  const members = visibleState.members || [];
  const activeMembers = members.filter((member) => member.status === "active");
  const pendingInvitations = members.filter((member) => member.status === "invited");

  return (
    <div className="space-y-5">
      {visibleState.status === "loading" && (
        <p role="status" className="rounded-2xl border bg-white p-5 text-sm text-slate-600">{t("agencyWorkspace.loading")}</p>
      )}
      {visibleState.status === "error" && (
        <section className="rounded-2xl border border-red-200 bg-white p-5">
          <p role="alert" className="text-sm text-red-700">{getApiErrorMessage(visibleState.error, t, t("agencyWorkspace.loadError"))}</p>
          <button type="button" onClick={() => loadWorkspace()} className="mt-3 rounded-lg border px-3 py-2 text-sm font-semibold">{t("agencyWorkspace.retry")}</button>
        </section>
      )}
      {feedbackForContext && (
        <p role={feedbackForContext.type === "error" || feedbackForContext.type === "local-error" || feedbackForContext.type === "success-refresh-error" ? "alert" : "status"} className={`rounded-xl p-3 text-sm ${feedbackForContext.type === "error" || feedbackForContext.type === "local-error" || feedbackForContext.type === "success-refresh-error" ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800"}`}>
          {feedbackForContext.type === "success-refresh-error"
            ? `${t("agencyWorkspace.refreshFailed")} ${getApiErrorMessage(feedbackForContext.error, t, t("agencyWorkspace.loadError"))}`
            : feedbackForContext.error
              ? getApiErrorMessage(feedbackForContext.error, t, t("agencyWorkspace.actionFailed"))
              : t(feedbackForContext.textKey)}
        </p>
      )}

      {confirmationForContext && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="presentation">
          <section role="alertdialog" aria-modal="true" aria-labelledby="agency-confirm-title" className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h2 id="agency-confirm-title" className="text-lg font-bold text-brand-navy">{t("agencyWorkspace.confirmTitle")}</h2>
            <p className="mt-2 text-sm text-slate-600">{t(confirmationForContext.messageKey)}</p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmation(null)} className="rounded-lg border px-3 py-2 text-sm font-semibold">{t("agencyWorkspace.keep")}</button>
              <button type="button" onClick={() => { const confirmAction = confirmationForContext.action; setConfirmation(null); confirmAction(); }} className="rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white">{t("agencyWorkspace.confirmAction")}</button>
            </div>
          </section>
        </div>
      )}

      {visibleState.status === "ready" && !isAgency && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-bold text-brand-navy">{t("agencyWorkspace.title")}</h2>
          <p className="mt-2 text-sm text-slate-600">{t(hasAgencyContext ? "agencyWorkspace.selectAgencyContext" : "agencyWorkspace.personalContext")}</p>
          {!hasAgencyContext && <form onSubmit={handleCreateAgency} className="mt-4 flex flex-col gap-3 sm:flex-row">
            <label className="flex-1 text-sm font-semibold text-slate-700">
              {t("agencyWorkspace.agencyName")}
              <input required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} disabled={actionForContext?.label === "create-agency"} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5" />
            </label>
              <button type="submit" disabled={actionForContext?.label === "create-agency" || name.trim().length < 2} className="self-end rounded-lg bg-brand-navy px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
              {actionForContext?.label === "create-agency" ? t("agencyWorkspace.processing") : t("agencyWorkspace.createAgency")}
            </button>
          </form>}
        </section>
      )}

      {visibleState.status === "ready" && isAgency && (
        <>
          <AgentSubscriptionPanel accountId={accountId} account={account} revision={revision} properties={properties} onPropertiesChanged={onPropertiesChanged} />
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-lg font-bold text-brand-navy">{t("agencyWorkspace.title")}</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">{t("agencyWorkspace.accountName")}</p><p className="mt-1 font-semibold">{visibleState.overview?.account?.name || account.name || t("agencyWorkspace.unnamed")}</p></div>
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">{t("agencyWorkspace.seats")}</p><p className="mt-1 font-semibold">{visibleState.overview?.seats?.active ?? activeMembers.length} / {visibleState.overview?.seats?.maximum ?? t("agencyWorkspace.notAvailable")}</p></div>
              <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">{t("agencyWorkspace.reservedSeats")}</p><p className="mt-1 font-semibold">{visibleState.overview?.seats?.reserved ?? pendingInvitations.length}</p></div>
            </div>
            {!agencyPlan && <p role="status" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t("agencyWorkspace.agencyPlanRequired")}</p>}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h3 className="text-base font-bold text-brand-navy">{t("agencyWorkspace.members")}</h3><p className="mt-1 text-sm text-slate-500">{t("agencyWorkspace.activeAndPendingOnly")}</p></div>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold">{activeMembers.length} {t("agencyWorkspace.active")}</span>
            </div>
            <div className="mt-4 divide-y divide-slate-100">
              {members.map((member) => (
                <div key={member._id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-brand-navy">{member.userId?.name || member.normalizedEmail}</p>
                    <p className="truncate text-xs text-slate-500">{member.userId?.email || member.normalizedEmail}</p>
                    {member.status === "invited" && <p className="mt-1 text-xs text-amber-700">{t("agencyWorkspace.expires")}: {formattedDate(member.expiresAt, language)}</p>}
                  </div>
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold">{t(`agencyWorkspace.role.${member.role}`)} · {member.status === "invited" ? t("agencyWorkspace.pending") : t("agencyWorkspace.active")}</span>
                  {isOwner && member.status === "active" && member.role !== "owner" && (
                    <div className="flex flex-wrap gap-2">
                      <select aria-label={`${t("agencyWorkspace.changeRole")} ${member.normalizedEmail}`} value={member.role} disabled={Boolean(actionForContext)} onChange={(event) => runAction("member-role", () => changeAgencyMemberRole(accountId, member._id, event.target.value))} className="rounded-lg border px-2 py-1.5 text-xs">
                        <option value="admin">{t("agencyWorkspace.role.admin")}</option>
                        <option value="member">{t("agencyWorkspace.role.member")}</option>
                      </select>
                      <button type="button" disabled={Boolean(actionForContext)} onClick={() => setConfirmation({ messageKey: "agencyWorkspace.confirmRemove", accountId: agencyId, revision, action: () => runAction("member-remove", () => removeAgencyMember(accountId, member._id)) })} className="rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-700 disabled:opacity-50">{t("agencyWorkspace.remove")}</button>
                    </div>
                  )}
                  {isOwner && member.status === "invited" && (
                    <button type="button" disabled={Boolean(actionForContext)} onClick={() => setConfirmation({ messageKey: "agencyWorkspace.confirmRevoke", accountId: agencyId, revision, action: () => runAction("invitation-revoke", () => revokeAgencyInvitation(accountId, member._id)) })} className="rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-700 disabled:opacity-50">{t("agencyWorkspace.revoke")}</button>
                  )}
                </div>
              ))}
              {members.length === 0 && <p className="py-4 text-sm text-slate-600">{t("agencyWorkspace.noMembers")}</p>}
            </div>
          </section>

          {isOwner && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="text-base font-bold text-brand-navy">{t("agencyWorkspace.inviteMember")}</h3>
              <p className="mt-1 text-sm text-slate-500">{t("agencyWorkspace.inviteRegisteredOnly")}</p>
              <form onSubmit={(event) => { event.preventDefault(); runAction("invitation-create", async () => { await createAgencyInvitation(accountId, { email: email.trim().toLowerCase(), role: inviteRole }); setEmail(""); }); }} className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
                <label className="text-sm font-semibold text-slate-700">{t("agencyWorkspace.email")}<input type="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} disabled={!agencyPlan || Boolean(actionForContext)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5" /></label>
                <label className="text-sm font-semibold text-slate-700">{t("agencyWorkspace.roleLabel")}<select value={inviteRole} onChange={(event) => setInviteRole(event.target.value)} disabled={!agencyPlan || Boolean(actionForContext)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5"><option value="member">{t("agencyWorkspace.role.member")}</option><option value="admin">{t("agencyWorkspace.role.admin")}</option></select></label>
                <button type="submit" disabled={!agencyPlan || Boolean(actionForContext) || !email.trim()} className="self-end rounded-lg bg-brand-navy px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{t(actionForContext?.label === "invitation-create" ? "agencyWorkspace.processing" : "agencyWorkspace.invite")}</button>
              </form>
            </section>
          )}

          {isOwner && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="text-base font-bold text-brand-navy">{t("agencyWorkspace.propertyContacts")}</h3>
              <p className="mt-1 text-sm text-slate-500">{t("agencyWorkspace.contactAuditStored")}</p>
              {!properties.length ? <p className="mt-3 text-sm text-slate-600">{t("agencyWorkspace.noProperties")}</p> : (
                <div className="mt-3 divide-y divide-slate-100">
                  {properties.map((property) => {
                    const currentContactId = property.agent?._id || property.agent;
                    return (
                      <label key={property._id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                        <span className="min-w-0 flex-1 truncate font-medium">{property.title}</span>
                        <select aria-label={`${t("agencyWorkspace.publicContact")} ${property.title}`} value={currentContactId ? String(currentContactId) : ""} disabled={!agencyPlan || Boolean(actionForContext)} onChange={(event) => runAction("contact-reassign", () => reassignPropertyContact(accountId, property._id, event.target.value))} className="max-w-full rounded-lg border px-3 py-2 disabled:opacity-50">
                          <option value="">{t("agencyWorkspace.selectContact")}</option>
                          {activeMembers.map((member) => <option key={member._id} value={String(member.userId?._id || member.userId)}>{member.userId?.name || member.normalizedEmail} · {member.normalizedEmail}</option>)}
                        </select>
                      </label>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {visibleState.status === "ready" && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-base font-bold text-brand-navy">{t("agencyWorkspace.myInvitations")}</h3>
          {!visibleState.invitations?.length ? <p className="mt-2 text-sm text-slate-600">{t("agencyWorkspace.noInvitations")}</p> : (
            <div className="mt-3 divide-y divide-slate-100">
              {visibleState.invitations.map((invitation) => (
                <div key={invitation._id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1"><p className="font-semibold">{invitation.accountId?.name || t("agencyWorkspace.agency")}</p><p className="text-xs text-slate-500">{t(`agencyWorkspace.role.${invitation.role}`)} · {t("agencyWorkspace.expires")}: {formattedDate(invitation.expiresAt, language)}</p></div>
                  <button type="button" disabled={Boolean(actionForContext)} onClick={() => runAction("invitation-accept", async () => { const result = await acceptAgencyInvitation(invitation._id); await onAccountContextChanged?.(String(result?.membership?.accountId || invitation.accountId?._id || "")); })} className="rounded-lg bg-brand-navy px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{t("agencyWorkspace.accept")}</button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
