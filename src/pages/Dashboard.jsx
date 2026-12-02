import { useState } from "react";
import { ArrowRight, BriefcaseBusiness, CalendarCheck, CheckCircle2, CircleDollarSign, Clock, Compass, Plus, Target, Trash2, UserRound } from "lucide-react";
import { Link } from "react-router-dom";
import StatCard from "../components/StatCard.jsx";
import JobCard from "../components/JobCard.jsx";
import ProgressBar from "../components/ProgressBar.jsx";
import { getJobMatch } from "../utils/jobMatcher.js";
import { formatRelativeDate } from "../utils/relativeDate.js";
import "./Dashboard.css";

export default function Dashboard({
  profile,
  setProfile,
  applications,
  savedJobs,
  roadmaps,
  jobs,
  careers = [],
  savedGuidance,
  goals = [],
  activities = [],
  onAddGoal,
  onToggleGoal,
  onDeleteGoal,
  onSaveJob,
  onJobDetails,
}) {
  const [editingName, setEditingName] = useState(false);
  const [goalTitle, setGoalTitle] = useState("");
  const [goalDate, setGoalDate] = useState("");
  const [goalBusy, setGoalBusy] = useState(false);

  const topCareers = savedGuidance?.results?.slice(0, 3) || [];
  const topCareer = topCareers[0];
  const preferredCareer = careers.find((c) => String(c.id) === String(profile.preferred_career_id));
  const recommendations = (jobs || [])
    .map((job) => ({ job, match: getJobMatch(job, profile.skills) }))
    .sort((a, b) => b.match - a.match)
    .slice(0, 3);
  const roadmapItems = (roadmaps || []).flatMap((roadmap) => roadmap.phases.flatMap((phase) => phase.topics));
  const completed = roadmapItems.filter((topic) => topic.complete).length;
  const progress = roadmapItems.length ? Math.round(completed / roadmapItems.length * 100) : 0;
  const statusList = ["Applied", "Under Review", "Shortlisted", "Interview", "Rejected", "Selected"];
  const counts = statusList.map((status) => ({
    status,
    count: applications.filter((app) => app.status === status).length,
  }));
  const maxCount = Math.max(1, ...counts.map((item) => item.count));
  const inProgressCount = ["Under Review", "Shortlisted", "Interview"].reduce(
    (sum, s) => sum + (counts.find((c) => c.status === s)?.count || 0),
    0,
  );
  const initials = (profile?.name || profile?.email || "?").split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();

  const submitGoal = async (event) => {
    event.preventDefault();
    if (!goalTitle.trim() || !onAddGoal) return;
    setGoalBusy(true);
    try {
      await onAddGoal(goalTitle.trim(), goalDate || null);
      setGoalTitle("");
      setGoalDate("");
    } finally {
      setGoalBusy(false);
    }
  };

  return (
    <div className="page-content dashboard-page">
      <div className="welcome-row">
        <div>
          <div className="welcome-heading">
            {editingName
              ? <input autoFocus value={profile.name} aria-label="Your name" onChange={(event) => setProfile({ ...profile, name: event.target.value })} onBlur={() => setEditingName(false)} onKeyDown={(event) => event.key === "Enter" && setEditingName(false)} />
              : <h1>Welcome back, {profile.name || "there"}</h1>}
            <button className="subtle-button" onClick={() => setEditingName(!editingName)}>{editingName ? "Done" : "Edit name"}</button>
          </div>
          <p className="page-subtitle">
            {profile.headline || (preferredCareer ? `Targeting ${preferredCareer.title}` : "Track your career plan, applications, and skill growth.")}
          </p>
        </div>
        <Link to="/guidance" className="button button-primary">Explore careers</Link>
      </div>

      <section className="stat-grid" aria-label="Career statistics">
        <StatCard icon={BriefcaseBusiness} label="Jobs saved" value={savedJobs.length} />
        <StatCard icon={CheckCircle2} label="Applications" value={applications.length} tone="blue" />
        <StatCard icon={CalendarCheck} label="In review / interview" value={inProgressCount} tone="orange" />
        <StatCard icon={CircleDollarSign} label="Selected" value={counts.find((item) => item.status === "Selected")?.count || 0} tone="green" />
      </section>

      <div className="dashboard-main-grid">
        <section className="panel overview-panel">
          <div className="section-heading"><div><h2>Career recommendations</h2></div><Target className="heading-icon" size={21} /></div>
          <div className="overview-highlight">
            <div className="overview-orb"><Target size={21} /></div>
            <div>
              <span className="muted-label">Top skill match</span>
              <h3>{topCareer?.title || preferredCareer?.title || "Explore a career path"}</h3>
              <p>{profile.skills.length ? `Based on ${profile.skills.length} skills in your profile` : "Add skills to unlock tailored career matches"}</p>
            </div>
            <strong className="overview-score">{topCareer?.score || 0}%</strong>
          </div>
          <ProgressBar value={topCareer?.score || 0} label="Skills alignment" />
          {topCareers.length > 1 && (
            <div className="dashboard-career-pills">
              {topCareers.slice(1).map((c) => (
                <span key={c.id} className="career-mini-pill">{c.title} · <strong>{c.score}%</strong></span>
              ))}
            </div>
          )}
          <div className="overview-links">
            <Link to="/guidance">Explore career options <ArrowRight size={15} /></Link>
            <Link to="/roadmap">Open learning plan <ArrowRight size={15} /></Link>
          </div>
        </section>

        <section className="panel application-chart">
          <div className="section-heading"><div><h2>Application status</h2></div><Link className="quiet-link" to="/jobs">Manage <ArrowRight size={15} /></Link></div>
          <div className="chart-total"><strong>{applications.length}</strong><span>total applications</span></div>
          <div className="bar-chart" role="img" aria-label={counts.map((item) => `${item.status}: ${item.count}`).join(", ")}>
            {counts.map((item) => (
              <div className="chart-column" key={item.status}>
                <div className="chart-bar-area"><span className="chart-bar" style={{ height: `${Math.max(8, item.count / maxCount * 100)}%` }} /><b>{item.count}</b></div>
                <span className="chart-label">{item.status}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="dashboard-profile-goals-grid">
        <section className="panel dashboard-profile-card">
          <div className="section-heading"><div><h2>Your profile</h2></div><Link className="quiet-link" to="/account">Edit profile <ArrowRight size={15} /></Link></div>
          <div className="profile-card-head">
            <span className="profile-card-avatar">
              {profile.avatarUrl ? <img src={profile.avatarUrl} alt={profile.name || "Profile"} /> : initials || <UserRound size={18} />}
            </span>
            <div className="profile-card-meta">
              <strong>{profile.name || "Student"}</strong>
              <span>{profile.headline || profile.education || "Add your headline & education"}</span>
              <small>{profile.experience || "Entry"} level{profile.preferred_location ? ` · ${profile.preferred_location}` : ""}</small>
            </div>
          </div>
          <ProgressBar value={profile.profile_completion || 0} label={`Profile completion · ${profile.profile_completion || 0}%`} />
          <div className="profile-skill-summary">
            {profile.skills.length ? profile.skills.slice(0, 6).map((skill) => <span key={skill}>{skill}</span>) : <span className="muted-chip">No skills added yet</span>}
          </div>
        </section>

        <section className="panel dashboard-goals-card">
          <div className="section-heading"><div><h2>Career goals</h2></div><Compass className="heading-icon" size={19} /></div>
          <form className="goal-form" onSubmit={submitGoal}>
            <input
              value={goalTitle}
              onChange={(event) => setGoalTitle(event.target.value)}
              placeholder="e.g. Complete React portfolio project"
              aria-label="New career goal"
              maxLength="200"
            />
            <input
              type="date"
              value={goalDate}
              onChange={(event) => setGoalDate(event.target.value)}
              aria-label="Target date"
            />
            <button type="submit" className="button button-primary" disabled={goalBusy || goalTitle.trim().length < 2}>
              <Plus size={15} /> Add
            </button>
          </form>
          {!goals.length ? (
            <p className="dashboard-empty-note">Set short-term milestones for applications, certifications, or skills.</p>
          ) : (
            <ul className="goal-list">
              {goals.slice(0, 6).map((goal) => (
                <li key={goal.id} className={`goal-item ${goal.isCompleted ? "goal-done" : ""}`}>
                  <label>
                    <input type="checkbox" checked={goal.isCompleted} onChange={() => onToggleGoal?.(goal)} />
                    <span>{goal.title}</span>
                  </label>
                  {goal.targetDate && <small>{goal.targetDate}</small>}
                  <button type="button" className="icon-button" aria-label={`Delete goal ${goal.title}`} onClick={() => onDeleteGoal?.(goal)}>
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel dashboard-activity-card">
          <div className="section-heading"><div><h2>Recent activities</h2></div><Clock className="heading-icon" size={19} /></div>
          {!activities.length ? (
            <p className="dashboard-empty-note">Your recent assessments, saved jobs, applications, and roadmap progress will appear here.</p>
          ) : (
            <ul className="activity-list">
              {activities.slice(0, 6).map((activity) => (
                <li key={activity.id} className="activity-item">
                  <span className="activity-dot" aria-hidden="true" />
                  <div>
                    <strong>{activity.title}</strong>
                    <small>{[activity.details, formatRelativeDate(activity.createdAt)].filter(Boolean).join(" · ")}</small>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="dashboard-lower-grid">
        <section className="section-block">
          <div className="section-heading"><div><h2>Recommended jobs</h2></div><Link className="quiet-link" to="/jobs">Browse all <ArrowRight size={15} /></Link></div>
          <div className="dashboard-job-grid">{recommendations.map(({ job, match }) => <JobCard key={job.id} job={job} match={match} saved={savedJobs.includes(job.id)} onSave={onSaveJob} onDetails={onJobDetails} />)}</div>
        </section>
        <section className="panel skill-progress-panel">
          <div className="section-heading"><div><h2>Skill development</h2></div><Link className="icon-button" to="/roadmap" aria-label="Open roadmap"><ArrowRight size={17} /></Link></div>
          <div className="learning-stat"><strong>{progress}%</strong><span>overall complete</span></div>
          <ProgressBar value={progress} />
          <div className="dashboard-phase-progress">
            {["Beginner", "Intermediate", "Advanced"].map((phaseName) => {
              const phaseTopics = (roadmaps || []).flatMap((roadmap) => roadmap.phases.find((phase) => phase.name === phaseName)?.topics || []);
              const phaseCompleted = phaseTopics.filter((topic) => topic.complete).length;
              return <ProgressBar key={phaseName} label={`${phaseName} topics · ${phaseCompleted}/${phaseTopics.length}`} value={phaseTopics.length ? Math.round(phaseCompleted / phaseTopics.length * 100) : 0} />;
            })}
          </div>
          <p className="roadmap-summary">{completed} topic{completed === 1 ? "" : "s"} checked off across your learning paths.</p>
          <Link to="/roadmap" className="button button-soft"><Plus size={15} /> Continue learning</Link>
        </section>
      </div>
      <footer className="app-footer">Career recommendations use a rule-based assessment. Job listings are fictional examples for demonstration.</footer>
    </div>
  );
}