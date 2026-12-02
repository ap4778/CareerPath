import { useMemo, useState } from "react";
import { Award, BookOpen, BriefcaseBusiness, Check, GraduationCap, LoaderCircle, Search, TrendingUp } from "lucide-react";
import { Link } from "react-router-dom";
import SkillTagInput from "../components/SkillTagInput.jsx";
import CareerCard from "../components/CareerCard.jsx";
import Modal from "../components/Modal.jsx";
import { api } from "../services/api.js";
import "./CareerGuidance.css";

const interestOptions = ["Building products", "Design", "Analyzing data", "Business", "People", "Research", "Systems", "Problem solving"];

export default function CareerGuidance({ profile, setProfile, savedGuidance, setSavedGuidance, careers = [], skills = [], notify }) {
  const [activeTab, setActiveTab] = useState("explore");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [selectedCareer, setSelectedCareer] = useState(null);

  const [form, setForm] = useState(savedGuidance?.inputs || profile);
  const [loading, setLoading] = useState(false);
  const [requestError, setRequestError] = useState("");
  const [results, setResults] = useState(savedGuidance?.results || []);

  const userSkillSet = useMemo(() => new Set((profile.skills || []).map((s) => s.toLowerCase())), [profile.skills]);
  const categories = useMemo(() => ["All", ...new Set(careers.map((c) => c.category))], [careers]);

  const filteredCareers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return careers.filter((career) => {
      const matchesCat = categoryFilter === "All" || career.category === categoryFilter;
      const matchesQuery = !q
        || career.title.toLowerCase().includes(q)
        || career.description.toLowerCase().includes(q)
        || career.skills.some((s) => s.name.toLowerCase().includes(q));
      return matchesCat && matchesQuery;
    });
  }, [careers, search, categoryFilter]);

  const toggleInterest = (interest) => setForm((current) => ({
    ...current,
    interests: current.interests.includes(interest)
      ? current.interests.filter((item) => item !== interest)
      : [...current.interests, interest],
  }));

  const getRecommendations = async (event) => {
    event.preventDefault();
    if (!form.skills.length && !form.interests.length) {
      notify("Add at least one skill or interest to get meaningful matches.");
      return;
    }
    setLoading(true);
    setRequestError("");
    try {
      const assessment = await api("/careers/recommendations", { method: "POST", body: form });
      const matches = assessment.results;
      setResults(matches);
      setSavedGuidance(assessment);
      setProfile({ ...profile, skills: form.skills, interests: form.interests, education: form.education, experience: form.experience });
      notify("Your career recommendations are ready.");
    } catch (error) {
      setRequestError(error.message || "Career recommendations could not be generated.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="page-content guidance-page">
      <div className="page-header">
        <div>
          <h1>Career exploration & guidance</h1>
          <p className="page-subtitle">Explore career paths, roadmaps, certifications, and personalized rule-based recommendations.</p>
        </div>
        <span className="local-badge">{careers.length} career paths</span>
      </div>

      <div className="career-mode-tabs" role="tablist" aria-label="Career tools">
        <button type="button" role="tab" aria-selected={activeTab === "explore"} className={activeTab === "explore" ? "selected" : ""} onClick={() => setActiveTab("explore")}>
          Explore careers
        </button>
        <button type="button" role="tab" aria-selected={activeTab === "assess"} className={activeTab === "assess" ? "selected" : ""} onClick={() => setActiveTab("assess")}>
          Career assessment
        </button>
      </div>

      {activeTab === "explore" ? (
        <section className="career-explorer-section">
          <div className="panel career-filter-bar">
            <label className="search-field">
              <Search size={16} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search careers or skills (e.g. Software Developer, AI/ML, Cloud)…"
                aria-label="Search careers"
              />
            </label>
            <div className="career-cat-chips">
              {categories.map((cat) => (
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

          <div className="career-catalog-grid">
            {filteredCareers.map((career) => {
              const matchedCount = career.skills.filter((s) => userSkillSet.has(s.name.toLowerCase())).length;
              return (
                <article className="panel career-catalog-card" key={career.id}>
                  <div className="career-catalog-top">
                    <span className="career-cat-tag">{career.category}</span>
                    {matchedCount > 0 && <span className="match-pill">{matchedCount}/{career.skills.length} skills</span>}
                  </div>
                  <h3>{career.title}</h3>
                  <p className="career-description">{career.description}</p>
                  <div className="career-detail-row"><span>Salary outlook</span><strong>{career.salary}</strong></div>
                  <div className="career-detail-row"><span><TrendingUp size={14} /> Growth</span><strong>{career.growth}</strong></div>
                  <div className="mini-tags">
                    {career.skills.slice(0, 5).map((skill) => (
                      <span key={skill.name} className={userSkillSet.has(skill.name.toLowerCase()) ? "skill-hit" : ""}>
                        {userSkillSet.has(skill.name.toLowerCase()) && <Check size={11} />}
                        {skill.name}
                      </span>
                    ))}
                  </div>
                  <div className="career-card-footer">
                    <button type="button" className="button button-soft" onClick={() => setSelectedCareer(career)}>
                      Explore details
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        setProfile({ ...profile, preferred_career_id: career.id }, true);
                        notify(`Target career set to ${career.title}.`);
                      }}
                    >
                      {String(profile.preferred_career_id) === String(career.id) ? "Target career ✓" : "Set as target"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : (
        <div className="guidance-layout">
          <form className="panel guidance-form" onSubmit={getRecommendations}>
            <div className="section-heading"><div><h2>Tell us about you</h2><p className="form-intro">A few details help us find a better fit.</p></div></div>
            <label className="field-label">Your skills <span>Required to improve the match</span></label>
            <SkillTagInput value={form.skills} onChange={(next) => setForm({ ...form, skills: next })} suggestions={skills} />
            <fieldset className="interest-fieldset"><legend>What are you interested in?</legend><div className="interest-chips">{interestOptions.map((interest) => <button type="button" key={interest} className={`interest-chip ${form.interests.includes(interest) ? "selected" : ""}`} aria-pressed={form.interests.includes(interest)} onClick={() => toggleInterest(interest)}>{interest}</button>)}</div></fieldset>
            <div className="form-two-columns">
              <label className="field-label">Education level<select value={form.education} onChange={(event) => setForm({ ...form, education: event.target.value })}><option>High school</option><option>Associate degree</option><option>Bachelor's degree</option><option>Master's degree</option><option>Doctorate</option></select></label>
              <label className="field-label">Experience level<select value={form.experience} onChange={(event) => setForm({ ...form, experience: event.target.value })}><option>Entry</option><option>Mid</option><option>Senior</option></select></label>
            </div>
            <button type="submit" className="button button-primary recommendation-button" disabled={loading}>{loading ? <><LoaderCircle className="spin" size={17} /> Calculating recommendations…</> : "Get recommendations"}</button>
            <p className="privacy-note">Your profile and assessment history are saved to your account. Matching is rule-based, not a live AI service.</p>
          </form>
          <section className="recommendations-area">
            <div className="section-heading"><div><h2>Career recommendations</h2></div></div>
            {requestError && <p className="guidance-error" role="alert">{requestError}</p>}
            {!results.length ? <div className="empty-state panel"><h3>No recommendations yet</h3><p>Add skills or interests, then get recommendations to compare career paths.</p></div> : <div className="career-results">{results.map((career, index) => <CareerCard key={career.id} career={career} rank={index + 1} onExplore={(item) => setSelectedCareer(careers.find((c) => c.id === item.id) || item)} />)}</div>}
            <div className="algorithm-explainer"><p><strong>How matching works</strong><br />The score combines skill overlap (60%), interest match (25%) and experience fit (15%). Recommendations use a sample career catalogue and are not live labor-market data.</p></div>
          </section>
        </div>
      )}

      <Modal open={Boolean(selectedCareer)} onClose={() => setSelectedCareer(null)} title={selectedCareer?.title || "Career details"}>
        {selectedCareer && (
          <div className="career-detail-modal">
            <p className="career-modal-intro">{selectedCareer.description}</p>
            <div className="career-modal-stats">
              <div><span>Salary outlook</span><strong>{selectedCareer.salary}</strong></div>
              <div><span>Growth</span><strong>{selectedCareer.growth}</strong></div>
            </div>

            <div className="career-detail-block">
              <h4><GraduationCap size={16} /> Educational requirements</h4>
              <p>{selectedCareer.educationRequirements || "Bachelor's degree in a related technical field or strong project portfolio."}</p>
            </div>

            <div className="career-detail-block">
              <h4>Required skills</h4>
              <div className="mini-tags">
                {(selectedCareer.skills || []).map((skill) => (
                  <span key={skill.name} className={userSkillSet.has(skill.name.toLowerCase()) ? "skill-hit" : ""}>
                    {userSkillSet.has(skill.name.toLowerCase()) && <Check size={11} />}
                    {skill.name}
                  </span>
                ))}
              </div>
            </div>

            {selectedCareer.opportunities?.length > 0 && (
              <div className="career-detail-block">
                <h4><BriefcaseBusiness size={16} /> Career opportunities</h4>
                <div className="mini-tags">
                  {selectedCareer.opportunities.map((role) => <span key={role}>{role}</span>)}
                </div>
              </div>
            )}

            {selectedCareer.certifications?.length > 0 && (
              <div className="career-detail-block">
                <h4><Award size={16} /> Relevant certifications</h4>
                <ul className="career-modal-list">
                  {selectedCareer.certifications.map((cert) => <li key={cert}>{cert}</li>)}
                </ul>
              </div>
            )}

            {selectedCareer.roadmapSteps?.length > 0 && (
              <div className="career-detail-block">
                <h4><BookOpen size={16} /> Learning roadmap</h4>
                <ol className="career-modal-roadmap">
                  {selectedCareer.roadmapSteps.map((step) => (
                    <li key={step.id}>
                      <strong>{step.phase} · {step.title}</strong>
                      <span>{step.duration} — {step.description}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            <div className="career-modal-actions">
              <button
                type="button"
                className="button button-primary"
                onClick={() => {
                  setProfile({ ...profile, preferred_career_id: selectedCareer.id }, true);
                  notify(`Target career set to ${selectedCareer.title}.`);
                }}
              >
                Set as target career
              </button>
              <Link to="/roadmap" className="button button-soft" onClick={() => setSelectedCareer(null)}>
                Open interactive roadmap
              </Link>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}