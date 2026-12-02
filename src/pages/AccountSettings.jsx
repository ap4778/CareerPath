import { useState } from "react";
import { Award, Camera, FileText, FolderGit2, GraduationCap, Plus, Trash2, UserRound } from "lucide-react";
import { Link } from "react-router-dom";
import SkillTagInput from "../components/SkillTagInput.jsx";
import { api } from "../services/api.js";
import "./AccountSettings.css";

const makeTempId = () => `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

function resizeImageFile(file) {
  return new Promise((resolve, reject) => {
    const allowed = ["image/png", "image/jpeg", "image/webp"];
    if (!allowed.includes(file.type)) {
      reject(new Error("Please upload a PNG, JPEG, or WebP image."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the selected image."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file."));
      img.onload = () => {
        const maxDim = 256;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const outputType = file.type === "image/png" ? "image/png" : "image/jpeg";
        const dataUrl = canvas.toDataURL(outputType, 0.85);
        if (dataUrl.length > 850000) {
          reject(new Error("Image is still too large after compression. Try a smaller file."));
          return;
        }
        resolve(dataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export default function AccountSettings({ profile, setProfile, careers = [], skills = [], onSyncToResume, notify }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [avatarError, setAvatarError] = useState("");

  const update = (key, value, immediate = false) => setProfile({ ...profile, [key]: value }, immediate);

  const handleAvatarChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setAvatarError("");
    try {
      const dataUrl = await resizeImageFile(file);
      update("avatarUrl", dataUrl, true);
    } catch (error) {
      setAvatarError(error.message || "Could not upload profile picture.");
    }
  };

  const updateListEntry = (listKey, id, field, value) => {
    const current = profile[listKey] || [];
    update(listKey, current.map((item) => item.id === id ? { ...item, [field]: value } : item));
  };

  const addListEntry = (listKey, template) => {
    const current = profile[listKey] || [];
    update(listKey, [{ id: makeTempId(), ...template }, ...current], true);
  };

  const removeListEntry = (listKey, id) => {
    const current = profile[listKey] || [];
    update(listKey, current.filter((item) => item.id !== id), true);
  };

  const changePassword = async (event) => {
    event.preventDefault();
    if (newPassword.length < 8 || !/(?=.*[A-Za-z])(?=.*\d)/.test(newPassword)) {
      setPasswordError("New password must be at least 8 characters and include a letter and a number.");
      return;
    }
    setPasswordError("");
    setPasswordBusy(true);
    try {
      await api("/auth/password", { method: "PATCH", body: { currentPassword, newPassword } });
      setCurrentPassword("");
      setNewPassword("");
      notify("Password changed successfully.");
    } catch (error) {
      setPasswordError(error.message || "Password could not be changed.");
    } finally {
      setPasswordBusy(false);
    }
  };

  const initials = (profile.name || profile.email || "?").split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();

  return (
    <div className="page-content account-settings-page">
      <div className="page-header">
        <div>
          <h1>Profile & settings</h1>
          <p className="page-subtitle">Manage your personal details, education, projects, certifications, and resume summary.</p>
        </div>
        <span className="local-badge">Profile completion · {profile.profile_completion || 0}%</span>
      </div>

      <section className="panel settings-panel">
        <div className="section-heading">
          <div><h2>Profile picture & personal information</h2><p>Changes save automatically to your account.</p></div>
        </div>
        <div className="avatar-upload-row">
          <div className="profile-avatar-preview">
            {profile.avatarUrl ? <img src={profile.avatarUrl} alt={profile.name || "Profile picture"} /> : <span>{initials || <UserRound size={24} />}</span>}
          </div>
          <div className="avatar-upload-actions">
            <label className="button button-soft upload-label">
              <Camera size={15} /> Upload photo
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleAvatarChange} hidden />
            </label>
            {profile.avatarUrl && (
              <button type="button" className="text-button" onClick={() => update("avatarUrl", "", true)}>Remove photo</button>
            )}
            <small>PNG, JPEG, or WebP. Automatically resized for fast loading.</small>
            {avatarError && <small className="field-error" role="alert">{avatarError}</small>}
          </div>
        </div>

        <div className="settings-grid">
          <label className="field-label">Full name<input value={profile.name || ""} onChange={(event) => update("name", event.target.value)} maxLength="120" /></label>
          <label className="field-label">Email address<input type="email" value={profile.email || ""} onChange={(event) => update("email", event.target.value)} maxLength="254" /></label>
          <label className="field-label">Headline<input value={profile.headline || ""} onChange={(event) => update("headline", event.target.value)} maxLength="160" placeholder="e.g. Computer Science Student · React & SQL" /></label>
          <label className="field-label">Phone<input type="tel" value={profile.phone || ""} onChange={(event) => update("phone", event.target.value)} maxLength="40" placeholder="+1 555 0100" /></label>
          <label className="field-label">Highest education<select value={profile.education || "Bachelor's degree"} onChange={(event) => update("education", event.target.value)}>{["High school", "Associate degree", "Bachelor's degree", "Master's degree", "Doctorate"].map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="field-label">Experience level<select value={profile.experience || "Entry"} onChange={(event) => update("experience", event.target.value)}>{["Entry", "Mid", "Senior"].map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="field-label">Preferred career<select value={profile.preferred_career_id || ""} onChange={(event) => update("preferred_career_id", event.target.value || null)}><option value="">Choose a career</option>{careers.map((career) => <option key={career.id} value={career.id}>{career.title}</option>)}</select></label>
          <label className="field-label">Preferred job location<input value={profile.preferred_location || ""} onChange={(event) => update("preferred_location", event.target.value)} maxLength="160" placeholder="City, region, or Remote" /></label>
          <label className="field-label">LinkedIn URL<input type="url" value={profile.linkedinUrl || ""} onChange={(event) => update("linkedinUrl", event.target.value)} maxLength="500" placeholder="https://linkedin.com/in/…" /></label>
          <label className="field-label">GitHub URL<input type="url" value={profile.githubUrl || ""} onChange={(event) => update("githubUrl", event.target.value)} maxLength="500" placeholder="https://github.com/…" /></label>
          <label className="field-label settings-wide">Portfolio / Website<input type="url" value={profile.portfolioUrl || ""} onChange={(event) => update("portfolioUrl", event.target.value)} maxLength="500" placeholder="https://…" /></label>
          <label className="field-label settings-wide">Bio & qualifications<textarea rows="3" value={profile.bio || profile.qualifications || ""} onChange={(event) => update("bio", event.target.value)} maxLength="4000" placeholder="Summarize your background, career goals, and key coursework." /></label>
          <div className="settings-wide"><label className="field-label">Skills<SkillTagInput value={profile.skills || []} onChange={(value) => update("skills", value)} suggestions={skills} /></label></div>
          <label className="field-label settings-wide">Career interests<input value={(profile.interests || []).join(", ")} onChange={(event) => update("interests", event.target.value.split(",").map((item) => item.trim()).filter(Boolean))} placeholder="Building products, Design, Analyzing data" /><small className="field-hint">Separate interests with commas.</small></label>
        </div>
      </section>

      <section className="panel settings-panel">
        <div className="section-heading">
          <div><h2><GraduationCap size={18} /> Education details</h2><p>Add your degrees, schools, and graduation years.</p></div>
          <button type="button" className="button button-soft" onClick={() => addListEntry("educationEntries", { school: "", degree: "", fieldOfStudy: "", graduationYear: "" })}>
            <Plus size={15} /> Add education
          </button>
        </div>
        {!(profile.educationEntries || []).length ? (
          <p className="settings-empty">No education entries added yet.</p>
        ) : (
          <div className="profile-entries-list">
            {(profile.educationEntries || []).map((entry) => (
              <div className="profile-entry-card" key={entry.id}>
                <div className="settings-grid">
                  <label className="field-label">School / University<input value={entry.school || ""} onChange={(e) => updateListEntry("educationEntries", entry.id, "school", e.target.value)} placeholder="State University" /></label>
                  <label className="field-label">Degree<input value={entry.degree || ""} onChange={(e) => updateListEntry("educationEntries", entry.id, "degree", e.target.value)} placeholder="B.S. / B.Tech" /></label>
                  <label className="field-label">Field of study<input value={entry.fieldOfStudy || ""} onChange={(e) => updateListEntry("educationEntries", entry.id, "fieldOfStudy", e.target.value)} placeholder="Computer Science" /></label>
                  <label className="field-label">Graduation year<input value={entry.graduationYear || ""} onChange={(e) => updateListEntry("educationEntries", entry.id, "graduationYear", e.target.value)} placeholder="2026" /></label>
                </div>
                <button type="button" className="icon-button" aria-label="Remove education" onClick={() => removeListEntry("educationEntries", entry.id)}><Trash2 size={15} /></button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel settings-panel">
        <div className="section-heading">
          <div><h2><FolderGit2 size={18} /> Projects</h2><p>Showcase academic, open-source, or portfolio projects.</p></div>
          <button type="button" className="button button-soft" onClick={() => addListEntry("projects", { title: "", techStack: "", projectUrl: "", description: "" })}>
            <Plus size={15} /> Add project
          </button>
        </div>
        {!(profile.projects || []).length ? (
          <p className="settings-empty">No projects added yet.</p>
        ) : (
          <div className="profile-entries-list">
            {(profile.projects || []).map((proj) => (
              <div className="profile-entry-card" key={proj.id}>
                <div className="settings-grid">
                  <label className="field-label">Project title<input value={proj.title || ""} onChange={(e) => updateListEntry("projects", proj.id, "title", e.target.value)} placeholder="CareerPath Platform" /></label>
                  <label className="field-label">Tech stack<input value={proj.techStack || ""} onChange={(e) => updateListEntry("projects", proj.id, "techStack", e.target.value)} placeholder="React, Node.js, MySQL" /></label>
                  <label className="field-label settings-wide">Project URL<input type="url" value={proj.projectUrl || ""} onChange={(e) => updateListEntry("projects", proj.id, "projectUrl", e.target.value)} placeholder="https://github.com/…" /></label>
                  <label className="field-label settings-wide">Description<textarea rows="2" value={proj.description || ""} onChange={(e) => updateListEntry("projects", proj.id, "description", e.target.value)} placeholder="Describe what you built and the measurable impact." /></label>
                </div>
                <button type="button" className="icon-button" aria-label="Remove project" onClick={() => removeListEntry("projects", proj.id)}><Trash2 size={15} /></button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel settings-panel">
        <div className="section-heading">
          <div><h2><Award size={18} /> Certifications</h2><p>Record verified courses, certificates, and credentials.</p></div>
          <button type="button" className="button button-soft" onClick={() => addListEntry("certifications", { name: "", issuer: "", issueYear: "", credentialUrl: "" })}>
            <Plus size={15} /> Add certification
          </button>
        </div>
        {!(profile.certifications || []).length ? (
          <p className="settings-empty">No certifications added yet.</p>
        ) : (
          <div className="profile-entries-list">
            {(profile.certifications || []).map((cert) => (
              <div className="profile-entry-card" key={cert.id}>
                <div className="settings-grid">
                  <label className="field-label">Certification name<input value={cert.name || ""} onChange={(e) => updateListEntry("certifications", cert.id, "name", e.target.value)} placeholder="AWS Certified Cloud Practitioner" /></label>
                  <label className="field-label">Issuing organization<input value={cert.issuer || ""} onChange={(e) => updateListEntry("certifications", cert.id, "issuer", e.target.value)} placeholder="Amazon Web Services" /></label>
                  <label className="field-label">Year<input value={cert.issueYear || ""} onChange={(e) => updateListEntry("certifications", cert.id, "issueYear", e.target.value)} placeholder="2026" /></label>
                  <label className="field-label">Credential URL<input type="url" value={cert.credentialUrl || ""} onChange={(e) => updateListEntry("certifications", cert.id, "credentialUrl", e.target.value)} placeholder="https://…" /></label>
                </div>
                <button type="button" className="icon-button" aria-label="Remove certification" onClick={() => removeListEntry("certifications", cert.id)}><Trash2 size={15} /></button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel settings-panel">
        <div className="section-heading">
          <div><h2><FileText size={18} /> Resume information</h2><p>Keep a ready-to-use career summary and sync directly with your Resume Builder.</p></div>
          <div className="resume-sync-actions">
            {onSyncToResume && <button type="button" className="button button-soft" onClick={onSyncToResume}>Sync profile to resume</button>}
            <Link to="/resume" className="button button-primary">Open Resume Builder</Link>
          </div>
        </div>
        <label className="field-label">
          Professional resume summary
          <textarea rows="3" value={profile.resumeSummary || ""} onChange={(e) => update("resumeSummary", e.target.value)} maxLength="4000" placeholder="Write a concise 2–3 sentence summary highlighting your strengths and target role." />
        </label>
      </section>

      <section className="panel settings-panel">
        <div className="section-heading">
          <div><h2>Change password</h2></div>
          <button type="button" className="text-button" onClick={() => setShowPasswords(!showPasswords)}>
            {showPasswords ? "Hide passwords" : "Show passwords"}
          </button>
        </div>
        <form className="password-change-form" onSubmit={changePassword}>
          <label className="field-label">Current password<input type={showPasswords ? "text" : "password"} autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required maxLength="128" /></label>
          <label className="field-label">New password<input type={showPasswords ? "text" : "password"} autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required minLength="8" maxLength="128" placeholder="8+ chars with letters & numbers" /></label>
          {passwordError && <p className="account-error settings-wide" role="alert">{passwordError}</p>}
          <button className="button button-primary" disabled={passwordBusy || newPassword.length < 8}>{passwordBusy ? "Updating…" : "Update password"}</button>
        </form>
      </section>
    </div>
  );
}