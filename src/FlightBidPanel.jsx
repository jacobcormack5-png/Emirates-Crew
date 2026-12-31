import React, { useEffect, useRef, useState } from "react";
import { Check, RefreshCw, X, ClipboardCheck } from "lucide-react";
import { supabase } from "./supabase";

const labels = {pending:"Pending review", accepted:"Allocated", declined:"Not selected", withdrawn:"Withdrawn"};

export default function FlightBidPanel({flight, userId, dutyGroups, setFlights, notify, mode="crew"}) {
  const [snapshot,setSnapshot]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const alive=useRef(true);
  const active=useRef(false);
  const flightId=flight.id;
  const sync=async (operation="list", requestedRole=null, bidId=null)=>{
    if(active.current)return;
    active.current=true;setBusy(true);setError("");
    try{
      const {data,error:rpcError}=await supabase.rpc("flight_bid_action", {
        fid:flightId,operation,requested_role:requestedRole,bid_id:bidId
      });
      if(!alive.current)return;
      if(rpcError || !data)throw Error(rpcError?.message || "Flight bids are unavailable.");
      setSnapshot(data);
      setFlights(current=>current.map(item=>item.id!==flightId?item:{
        ...item, claim:data.claimant?{...item.claim,claimed_by:data.claimant}:null,
        assignments:Object.fromEntries((data.allocations||[]).map(row=>[
          row.duty_role+":"+(row.slot_number-1),row.mine?"You":"Crew member"
        ])),
        myAllocation:(data.allocations||[]).some(row=>row.mine),
      }));
      if(operation!=="list")notify({submit:"Bid submitted",withdraw:"Bid withdrawn",accept:"Crew allocated",decline:"Bid declined",unassign:"Allocation removed; bid reopened"}[operation]);
    }catch(e){if(alive.current){setError(e.message || "Could not update bids.");if(operation!=="list")notify(e.message || "Could not update bids.");}}
    finally{active.current=false;if(alive.current)setBusy(false);}
  };
  useEffect(()=>{alive.current=true;void sync();return()=>{alive.current=false;};},[flightId]);
  const count=(role)=>snapshot?.allocations?.filter(row=>row.duty_role===role).length||0;
  const capacity=role=>dutyGroups.flatMap(group=>group.roles).find(([name])=>name===role)?.[1]||0;
  const own=snapshot?.bids?.filter(row=>row.user_id===userId)||[];
  const assigned=snapshot?.allocations?.some(row=>row.mine);
  const open=["scheduled","boarding"].includes(snapshot?.status);
  const pending=snapshot?.bids?.filter(row=>row.status==="pending")||[];
  const reviewed=snapshot?.bids?.filter(row=>row.status!=="pending"&&row.status!=="withdrawn")||[];
  return <div className="bid-panel" aria-busy={busy}>
    <div className="bid-toolbar">
      <div><h3>{mode==="review"?"Crew bids by duty":"Request a duty"}</h3>
      <p>{mode==="review"?"Select a crew member who has bid for a duty. Confirm their qualifications and availability before assigning them.":"Bid for your preferred roles. A dispatcher must approve your request before you're allocated."}</p></div>
      <button className="secondary" disabled={busy} onClick={()=>sync()}><RefreshCw size={15}/>{busy?"Checking…":"Refresh"}</button>
    </div>
    {error&&<p className="bid-error" role="alert">{error}</p>}
    {!snapshot ? <p className="bid-muted" role="status">{busy?"Loading requests…":"Refresh to load requests."}</p>
    : mode==="review" ? !snapshot.can_manage ? <p className="bid-muted">Only the current flight claimant with Manage flight bids permission can review requests.</p> :
      <>
        <div className="bid-status"><strong>{pending.length} pending</strong><span>{snapshot.allocations.length} allocated</span></div>
        {pending.length ? dutyGroups.map(group=>{
          const duties=group.roles.filter(([role])=>pending.some(row=>row.duty_role===role));
          if(!duties.length)return null;
          return <div className="duty-group" key={group.title}>
            <h3>{group.title}</h3>
            {duties.map(([role,limit])=>{
              const applicants=pending.filter(row=>row.duty_role===role);
              const filled=count(role);
              return <section className="bid-reviewed" key={role}>
                <div className="bid-status"><strong>{role}</strong><span>{filled}/{limit} staffed · {applicants.length} pending {applicants.length===1?"bid":"bids"}</span></div>
                {applicants.map(row=><div className="bid-row" key={row.id}>
                  <div><strong>{row.name||"Crew member"}</strong><span>{filled>=limit?"Duty fully staffed":"Requested "+role}</span></div>
                  <div className="bid-actions">
                    <button className="primary" disabled={busy||!open||filled>=limit} onClick={()=>sync("accept",null,row.id)}><Check size={15}/> Assign crew</button>
                    <button className="secondary" disabled={busy||!open} onClick={()=>sync("decline",null,row.id)}><X size={15}/> Decline</button>
                  </div>
                </div>)}
              </section>;
            })}
          </div>;
        }):<p className="bid-muted">No pending bids.</p>}
        {reviewed.length>0&&<div className="bid-reviewed"><h4>Reviewed bids</h4>{reviewed.map(row=><div className="bid-row" key={row.id}><div><strong>{row.name||"Crew member"}</strong><span>{row.duty_role} · {labels[row.status]}</span></div>{row.status==="accepted"&&<button className="secondary" disabled={busy||!open} onClick={()=>sync("unassign",null,row.id)}>Remove allocation</button>}</div>)}</div>}
      </>
    : <>
      <div className="bid-status"><ClipboardCheck size={16}/><strong>{assigned?"You are allocated":snapshot.claimant?"Dispatcher assigned":"Awaiting dispatcher"}</strong><span>{own.filter(b=>b.status==="pending").length} pending bids</span></div>
      {!snapshot.can_submit&&!assigned&&<p className="bid-muted">Your role can view the roster but cannot submit new bids.</p>}
      {dutyGroups.map(group=><div className="duty-group" key={group.title}>
        <h3>{group.title}</h3>
        {group.roles.map(([role,limit])=>{
          const bid=own.find(row=>row.duty_role===role);
          const mine=snapshot.allocations.some(row=>row.mine&&row.duty_role===role);
          return <div className="bid-row" key={role}>
            <div><strong>{role}</strong><span>{count(role)}/{limit} staffed{mine?" · Your confirmed duty":""}</span></div>
            <div className="bid-actions">
              {bid&&bid.status!=="withdrawn"&&<span className={"bid-pill "+(bid.status==="accepted"?"accepted":"")}>{labels[bid.status]}</span>}
              {bid?.status==="pending"
                ? <button className="secondary" disabled={busy||!open} onClick={()=>sync("withdraw",null,bid.id)}>Withdraw</button>
                : !mine&&(!bid||bid.status==="withdrawn")&&<button className="primary" disabled={busy||assigned||!open||!snapshot.can_submit} onClick={()=>sync("submit",role)}>{count(role)>=limit?"Join waitlist":"Submit bid"}</button>}
            </div>
          </div>;
        })}
      </div>)}
    </>}
  </div>;
}
