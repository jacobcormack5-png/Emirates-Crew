import React, { useState } from "react";
import { ChevronDown, Edit3, Plus, Save, Search, ShieldCheck, Trash2, Users, X } from "lucide-react";
import { supabase } from "./supabase";
import "./roleCatalog.css";

const managementPermissions = new Set([
  "Manage documents", "Create vacancies", "Claim flights", "Schedule flights",
  "Review absences", "Manage discipline", "View debug dashboard", "Manage flight bids",
]);

const descriptions = {
  "View allocations": "Browse flights and confirmed duty assignments.",
  "Submit flight bids": "Request preferred duties for a dispatcher to review.",
  "Manage flight bids": "Approve, decline and remove allocations on flights you claim.",
  "Submit absence": "Submit and track leave requests.",
  "View records": "Access personal disciplinary records.",
  "View documentation": "Read crew documents.",
  "View vacancies": "Browse internal vacancies.",
  "Manage documents": "Add and edit documents.",
  "Create vacancies": "Publish and close vacancies.",
  "Claim flights": "Claim and release scheduled flights.",
  "Schedule flights": "Create and manage flight operations.",
  "Review absences": "Approve or deny absence requests.",
  "Manage discipline": "Issue and remove disciplinary actions.",
  "View debug dashboard": "Read your own account diagnostics and preview portal permissions.",
};

const keyOf = (value) => String(value ?? "");
const ordered = (items) => [...items].sort((a,b) => a.name.localeCompare(b.name));

export default function RoleCatalog({ roles, setRoles, notify, userId, crewMembers = [], permissions, automatic = false }) {
  const [search, setSearch] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [draft, setDraft] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [busy, setBusy] = useState("");
  const [memberOpen, setMemberOpen] = useState(false);
  const [memberSelections, setMemberSelections] = useState({});
  const query = search.trim().toLowerCase();
  const shown = ordered(roles).filter(role =>
    !query || role.name.toLowerCase().includes(query) || keyOf(role.discord_role_id).includes(query)
  );

  const edit = (role) => {
    setConfirmDelete(null);
    setDraft({ id: role.id, name: role.name, permissions: [...(role.permissions || [])] });
  };

  const create = async (event) => {
    event.preventDefault();
    const name = newName.trim();
    if (busy || draft) return;
    if (name.length < 2) return notify("Enter a role name of at least two characters.");
    setBusy("create");
    try {
      const { data, error } = await supabase.from("portal_roles")
        .insert({ name, permissions: [], created_by: userId }).select("*").single();
      if (error || !data) return notify(error?.message || "Could not create the role.");
      const role = { ...data, members: 0 };
      setRoles(current => ordered([...current, role]));
      setNewName("");
      setCreateOpen(false);
      setSearch("");
      edit(role);
      notify(`${name} created — select its permissions to continue.`);
    } catch (error) {
      notify(error.message || "Could not create the role.");
    } finally {
      setBusy("");
    }
  };

  const save = async (event) => {
    event.preventDefault();
    if (busy || !draft) return;
    const name = draft.name.trim();
    if (name.length < 2) return notify("Enter a role name of at least two characters.");
    setBusy("save");
    try {
      const { data, error } = await supabase.from("portal_roles")
        .update({ name, permissions: draft.permissions })
        .eq("id", draft.id).select("*").single();
      if (error || !data) return notify(error?.message || "Could not save the role.");
      setRoles(current => ordered(current.map(role =>
        keyOf(role.id) === keyOf(data.id) ? { ...role, ...data } : role
      )));
      setDraft(null);
      notify(`${name} saved`);
    } catch (error) {
      notify(error.message || "Could not save the role.");
    } finally {
      setBusy("");
    }
  };

  const remove = async (role) => {
    if (busy) return;
    setBusy("delete");
    try {
      const { data, error } = await supabase.from("portal_roles")
        .delete().eq("id", role.id).select("id").maybeSingle();
      if (error || !data) return notify(error?.message || "Could not delete the role.");
      setRoles(current => current.filter(item => keyOf(item.id) !== keyOf(role.id)));
      setConfirmDelete(null);
      notify(`${role.name} removed`);
    } catch (error) {
      notify(error.message || "Could not delete the role.");
    } finally {
      setBusy("");
    }
  };

  const assignedValue = (member) => {
    const id = keyOf(memberSelections[member.id] ?? member.portal_role_id);
    return roles.some(role => keyOf(role.id) === id) ? id : "";
  };

  const assign = async (member, roleId) => {
    if (busy) return;
    const before = assignedValue(member);
    if (before === roleId) return;
    setBusy("member:" + member.id);
    try {
      const { error } = await supabase.rpc("assign_portal_role", {
        target_user: member.id, new_role_id: roleId ? Number(roleId) : null,
      });
      if (error) return notify(error.message);
      setMemberSelections(current => ({ ...current, [member.id]: roleId }));
      setRoles(current => current.map(role => {
        const id = keyOf(role.id);
        const adjustment = (id === roleId ? 1 : 0) - (id === before ? 1 : 0);
        return adjustment ? { ...role, members: Math.max(0, (role.members || 0) + adjustment) } : role;
      }));
      notify("Member role updated");
    } catch (error) {
      notify(error.message || "Could not update member role.");
    } finally {
      setBusy("");
    }
  };

  return (
    <section className="panel role-catalog">
      <header className="catalog-header">
        <div className="catalog-heading">
          <ShieldCheck aria-hidden="true" />
          <div><h3>Role catalogue</h3><p>{automatic ? "Manage the permissions inherited from synced Discord roles." : "Configure portal roles and their permissions."}</p></div>
        </div>
        {!automatic && (
          <button className="primary catalog-button" onClick={() => setCreateOpen(open => !open)}
            disabled={Boolean(busy || draft)} aria-expanded={createOpen}>
            {createOpen ? <X /> : <Plus />} {createOpen ? "Close" : "Create role"}
          </button>
        )}
      </header>

      {createOpen && !automatic && (
        <form className="catalog-editor catalog-create" onSubmit={create}>
          <label className="field">
            <span>Role name</span>
            <input value={newName} onChange={event => setNewName(event.target.value)}
              maxLength={100} required placeholder="e.g. Ground Operations" autoFocus />
          </label>
          <p className="catalog-hint">Use the corresponding Discord role name for roles you expect to sync. Permissions can be configured after creation.</p>
          <div className="catalog-actions">
            <button className="primary catalog-button" type="submit" disabled={Boolean(busy) || newName.trim().length < 2}>
              <Plus /> {busy === "create" ? "Creating…" : "Create role"}
            </button>
            <button className="catalog-button" type="button" disabled={Boolean(busy)} onClick={() => setCreateOpen(false)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="catalog-toolbar">
        <label className="catalog-search">
          <Search aria-hidden="true" />
          <input value={search} onChange={event => setSearch(event.target.value)} aria-label="Search roles" placeholder="Search roles…" />
        </label>
        <span className="catalog-count">{shown.length} of {roles.length} roles</span>
      </div>

      <div className="catalog-list">
        {shown.length === 0 && <div className="catalog-empty">{roles.length ? "No matching roles." : "No portal roles yet."}</div>}
        {shown.map(role => {
          const editing = draft && keyOf(draft.id) === keyOf(role.id);
          const deleting = keyOf(confirmDelete) === keyOf(role.id);
          const permissionCount = (role.permissions || []).length;
          return (
            <article className={`catalog-row${editing ? " is-editing" : ""}`} key={role.id}>
              <div className="catalog-row-summary">
                <div className="catalog-role-info">
                  <div className="catalog-role-title">
                    <h4>{role.name}</h4>
                    <span className={`catalog-tag${role.discord_role_id ? " linked" : ""}`}>
                      {role.discord_role_id ? "Discord linked" : automatic ? "Not linked" : "Portal role"}
                    </span>
                  </div>
                  <div className="catalog-meta">
                    <span>{permissionCount} {permissionCount === 1 ? "permission" : "permissions"}</span>
                    <span className="catalog-dot" aria-hidden="true" />
                    <span>{role.members || 0} {(role.members || 0) === 1 ? "member" : "members"}</span>
                  </div>
                </div>
                <div className="catalog-actions">
                  <button className="catalog-button" type="button" aria-expanded={Boolean(editing)}
                    disabled={Boolean(busy || (draft && !editing))}
                    onClick={() => editing ? setDraft(null) : edit(role)}>
                    {editing ? <X /> : <Edit3 />} {editing ? "Close" : "Edit"}
                  </button>
                  <button className="catalog-button catalog-delete" type="button" aria-label={`Delete ${role.name}`}
                    disabled={Boolean(busy || draft)} onClick={() => setConfirmDelete(deleting ? null : role.id)}>
                    <Trash2 /> Delete
                  </button>
                </div>
              </div>

              {deleting && !editing && (
                <div className="catalog-confirm" role="alert">
                  <div><strong>Remove {role.name}?</strong><p>Its configured portal access will be removed.{role.discord_role_id ? " The bot may recreate the Discord-linked role with no permissions on a future sync." : ""}</p></div>
                  <div className="catalog-actions">
                    <button className="catalog-button catalog-delete" type="button" disabled={Boolean(busy)} onClick={() => remove(role)}>
                      {busy === "delete" ? "Removing…" : "Confirm removal"}
                    </button>
                    <button className="catalog-button" type="button" disabled={Boolean(busy)} onClick={() => setConfirmDelete(null)}>Cancel</button>
                  </div>
                </div>
              )}

              {editing && (
                <form className="catalog-editor" onSubmit={save}>
                  <div className="catalog-edit-fields">
                    <label className="field">
                      <span>Display name</span>
                      <input value={draft.name} onChange={event => setDraft(current => ({ ...current, name: event.target.value }))}
                        maxLength={100} required disabled={Boolean(busy)} />
                    </label>
                    <div className="catalog-link-info">
                      <span>Discord connection</span>
                      <strong>{role.discord_role_id ? "Linked to Discord" : "No Discord role linked yet"}</strong>
                      {role.discord_role_id && <small>Role ID: {role.discord_role_id}</small>}
                    </div>
                  </div>
                  {["Crew access", "Management access"].map((group, index) => (
                    <fieldset className="catalog-permission-group" key={group} disabled={Boolean(busy)}>
                      <legend>{group}</legend>
                      <div className="permission-grid catalog-permissions">
                        {permissions.filter(permission => managementPermissions.has(permission) === Boolean(index)).map(permission => (
                          <label key={permission}>
                            <span><strong>{permission}</strong><small>{descriptions[permission] || permission}</small></span>
                            <input type="checkbox" checked={draft.permissions.includes(permission)}
                              onChange={() => setDraft(current => ({
                                ...current,
                                permissions: current.permissions.includes(permission)
                                  ? current.permissions.filter(item => item !== permission)
                                  : [...current.permissions, permission],
                              }))} />
                            <i aria-hidden="true" />
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  ))}
                  <div className="catalog-actions">
                    <button className="primary catalog-button" type="submit" disabled={Boolean(busy) || draft.name.trim().length < 2}>
                      <Save /> {busy === "save" ? "Saving…" : "Save role"}
                    </button>
                    <button className="catalog-button" type="button" disabled={Boolean(busy)} onClick={() => setDraft(null)}>Cancel</button>
                  </div>
                </form>
              )}
            </article>
          );
        })}
      </div>

      {!automatic && (
        <div className="catalog-members">
          <button className="catalog-members-toggle" type="button" onClick={() => setMemberOpen(open => !open)} aria-expanded={memberOpen}>
            <Users aria-hidden="true" /><span>Member access <small>{crewMembers.length} members</small></span>
            <ChevronDown className={memberOpen ? "expanded" : ""} aria-hidden="true" />
          </button>
          {memberOpen && (
            <div className="assignment-list">
              {crewMembers.map(member => (
                <label key={member.id}>
                  <span><strong>{member.rp_name}</strong><small>{member.rank_name || member.discord_username || "Crew member"}</small></span>
                  <select value={assignedValue(member)} onChange={event => assign(member, event.target.value)}
                    aria-label={`Portal role for ${member.rp_name}`} disabled={Boolean(busy)}>
                    <option value="">No portal role</option>
                    {ordered(roles).map(role => <option key={role.id} value={keyOf(role.id)}>{role.name}</option>)}
                  </select>
                </label>
              ))}
              {!crewMembers.length && <div className="catalog-empty">No members available.</div>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
