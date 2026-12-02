import { useMemo, useState } from "react";
import { BookOpen, CheckCircle2, ChevronDown, Code2, ExternalLink, MessageSquare, Sparkles, Terminal } from "lucide-react";
import ProgressBar from "../components/ProgressBar.jsx";
import { getSkillGaps } from "../utils/skillGap.js";
import "./SkillsRoadmap.css";

const SKILL_CATEGORIES = ["All", "Technical", "Programming", "Communication", "Interview Prep"];

const SKILL_TRACK_META = [
  { key: "Technical", label: "Technical skills", icon: Terminal, tip: "Core architectures, tools, and domain concepts." },
  { key: "Programming", label: "Programming skills", icon: Code2, tip: "Hands-on coding, algorithms, and frameworks." },
  { key: "Communication", label: "Communication skills", icon: MessageSquare, tip: "Technical writing, demos, and stakeholder clarity." },
  { key: "Interview Prep", label: "Interview preparation", icon: BookOpen, tip: "Mock interviews, system design, and behavioral prep." },
];

export default function SkillsRoadmap({ profile, roadmaps = [], careers = [], savedGuidance, onToggleStep }) {
  const recommendedCareerId = profile?.preferred_career_id || savedGuidance?.results?.[0]?.id || "";
  const defaultRoadmap = roadmaps.find((r) => String(r.careerId) === String(recommendedCareerId)) || roadmaps[0];
  const [selectedId, setSelectedId] = useState(defaultRoadmap?.id || "");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [openPhases, setOpenPhases] = useState({ Beginner: true, Intermediate: true, Advanced: true });

  const roadmap = roadmaps.find((item) => item.id === selectedId) || defaultRoadmap || roadmaps[0];
  const career = careers.find((item) => item.id === roadmap?.careerId);
  const gaps = useMemo(() => (career ? getSkillGaps(career, profile.skills) : []), [career, profile.skills]);

  if (!roadmap) {
    return (
      <div className="page-content roadmap-page">
        <div className="page-header">
          <div>
            <h1>Skills & learning roadmap</h1>
            <p className="page-subtitle">No learning roadmaps have been configured yet.</p>
          </div>
        </div>
      </div>
    );
  }

  const allTopics = roadmap.phases.flatMap((phase) => phase.topics);
  const completed = allTopics.filter((topic) => topic.complete).length;
  const percent = allTopics.length ? Math.round(completed / allTopics.length * 100) : 0;
  const isPersonalized = Boolean(recommendedCareerId && String(roadmap.careerId) === String(recommendedCareerId));

  return (
    <div className="page-content roadmap-page">
      <div className="page-header">
        <div>
          <h1>Skill development & roadmap</h1>
          <p className="page-subtitle">
            Learning plan for {roadmap.career}
            {isPersonalized && <span className="personalized-badge"><Sparkles size={13} /> Personalized for your target career</span>}
          </p>
        </div>
        <div className="roadmap-select-wrap">
          <label htmlFor="roadmap-career">Target career</label>
          <select id="roadmap-career" value={roadmap.id} onChange={(event) => setSelectedId(event.target.value)}>
            {roadmaps.map((item) => <option key={item.id} value={item.id}>{item.career}</option>)}
          </select>
          <ChevronDown className="select-chevron" size={15} />
        </div>
      </div>

      <div className="roadmap-overview-grid">
        <section className="panel roadmap-progress-card">
          <div className="roadmap-progress-main">
            <div className="roadmap-ring" style={{ "--progress": `${percent}%` }}>
              <div><strong>{percent}%</strong><span>complete</span></div>
            </div>
            <div>
              <h2>{roadmap.career}</h2>
              <p>{completed} of {allTopics.length} topics completed</p>
            </div>
          </div>
          <ProgressBar value={percent} />
          <div className="roadmap-encouragement"><span>Progress is saved to your account.</span></div>
        </section>

        <section className="panel gap-card">
          <div className="section-heading"><div><h2>Skills to focus on</h2></div></div>
          {!gaps.length ? (
            <p className="gap-empty">Great job — you already have the listed skills for this path!</p>
          ) : (
            <div className="gap-list">
              {gaps.slice(0, 5).map((gap) => (
                <div className="gap-item" key={gap.name}>
                  <span className="gap-indicator" />
                  <strong>{gap.name}</strong>
                  <span className={`priority-badge priority-${gap.priority.toLowerCase()}`}>{gap.priority} priority</span>
                </div>
              ))}
            </div>
          )}
          <p className="gap-footnote">Compared against your saved profile skills.</p>
        </section>
      </div>

      <section className="skill-tracks-grid" aria-label="Skill development categories">
        {SKILL_TRACK_META.map(({ key, label, icon: Icon, tip }) => {
          const trackTopics = allTopics.filter((t) => (t.category || "Technical") === key);
          const trackDone = trackTopics.filter((t) => t.complete).length;
          const trackPct = trackTopics.length ? Math.round(trackDone / trackTopics.length * 100) : 0;
          return (
            <button
              type="button"
              key={key}
              className={`panel skill-track-card ${categoryFilter === key ? "active" : ""}`}
              onClick={() => setCategoryFilter(categoryFilter === key ? "All" : key)}
            >
              <div className="skill-track-head">
                <Icon size={17} />
                <strong>{label}</strong>
              </div>
              <p>{tip}</p>
              <ProgressBar
                label={trackTopics.length ? `${trackDone}/${trackTopics.length} completed` : "Included across paths"}
                value={trackPct}
              />
            </button>
          );
        })}
      </section>

      <section className="roadmap-phases">
        <div className="section-heading">
          <div><h2>Learning phases & resources</h2></div>
          <div className="category-filter-pills" role="group" aria-label="Filter by skill area">
            {SKILL_CATEGORIES.map((cat) => (
              <button
                type="button"
                key={cat}
                className={`interest-chip ${categoryFilter === cat ? "selected" : ""}`}
                onClick={() => setCategoryFilter(cat)}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>
        {roadmap.phases.map((phase, phaseIndex) => {
          const visibleTopics = categoryFilter === "All"
            ? phase.topics
            : phase.topics.filter((t) => (t.category || "Technical") === categoryFilter);
          const phaseDone = visibleTopics.filter((topic) => topic.complete).length;
          const isOpen = openPhases[phase.name];
          return (
            <article className={`panel phase-card ${phaseIndex === 0 ? "phase-current" : ""}`} key={phase.name}>
              <button
                className="phase-header"
                aria-expanded={isOpen}
                onClick={() => setOpenPhases({ ...openPhases, [phase.name]: !isOpen })}
              >
                <span className="phase-number">{phaseIndex + 1}</span>
                <span className="phase-heading-copy">
                  <strong>{phase.name}</strong>
                  <small>{phase.duration} · {phaseDone}/{visibleTopics.length} topics</small>
                </span>
                <span className="phase-progress">
                  <ProgressBar value={visibleTopics.length ? Math.round(phaseDone / visibleTopics.length * 100) : 0} />
                  <ChevronDown className={isOpen ? "chevron-open" : ""} size={18} />
                </span>
              </button>
              {isOpen && (
                <div className="phase-topics">
                  {!visibleTopics.length ? (
                    <p className="phase-empty-category">No {categoryFilter.toLowerCase()} topics in this phase. Select "All" to see every step.</p>
                  ) : (
                    visibleTopics.map((topic) => (
                      <label className={`topic-item ${topic.complete ? "topic-done" : ""}`} key={topic.id}>
                        <input type="checkbox" checked={Boolean(topic.complete)} onChange={() => onToggleStep(roadmap, topic)} />
                        <span className="topic-check"><CheckCircle2 size={17} /></span>
                        <span className="topic-copy">
                          <strong>
                            {topic.title}
                            {topic.category && <em className="topic-cat-badge">{topic.category}</em>}
                          </strong>
                          <small>
                            <span>{topic.duration}</span>
                            <span>{topic.description || "Use a current learning resource"}</span>
                          </small>
                        </span>
                        {topic.resource && (
                          <a href={topic.resource} target="_blank" rel="noreferrer" className="resource-link" aria-label={`Open learning resource for ${topic.title}`}>
                            <ExternalLink size={15} />
                          </a>
                        )}
                      </label>
                    ))
                  )}
                </div>
              )}
            </article>
          );
        })}
      </section>
      <p className="roadmap-disclaimer">Resource links open free learning documentation and tutorials relevant to your selected career path.</p>
    </div>
  );
}