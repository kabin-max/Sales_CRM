import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft, FloppyDisk } from '@phosphor-icons/react';
import { cmsService } from '../../lib/cmsService';
import { useToast } from '../../context/ToastContext';

export const CareerEditorPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(Boolean(id));
  const [saving, setSaving] = useState(false);

  const [careerData, setCareerData] = useState({
    title: '',
    type: 'Full-time',
    location: 'Kathmandu · Hybrid',
    description: '',
    requirements: '',
    application_link: '',
    is_active: true,
  });

  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }
    let active = true;
    const load = async () => {
      try {
        setLoading(true);
        const data = await cmsService.getCareer(id);
        if (!active) return;
        if (!data) {
          showToast('Career opening not found', 'error');
          navigate('/marketing/careers');
          return;
        }
        setCareerData({
          title: data.title || '',
          type: data.type || 'Full-time',
          location: data.location || '',
          description: data.description || '',
          requirements: data.requirements || '',
          application_link: data.application_link || '',
          is_active: data.is_active !== false,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not load career data';
        showToast(msg, 'error');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [id, navigate, showToast]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!careerData.title.trim()) {
      showToast('Please enter a job title', 'error');
      return;
    }
    if (!careerData.description.trim()) {
      showToast('Please enter a job description', 'error');
      return;
    }

    try {
      setSaving(true);
      await cmsService.saveCareer({
        id,
        title: careerData.title.trim(),
        type: careerData.type,
        location: careerData.location.trim(),
        description: careerData.description.trim(),
        requirements: careerData.requirements.trim(),
        application_link: careerData.application_link.trim(),
        is_active: careerData.is_active,
      });
      showToast(`Career ${id ? 'updated' : 'created'} successfully!`, 'success');
      navigate('/marketing/careers');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error saving career';
      showToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="crm-page">
        <div className="crm-card p-6 space-y-4">
          <div className="h-7 w-1/3 crm-skeleton" />
          <div className="h-64 crm-skeleton" />
        </div>
      </div>
    );
  }

  return (
    <div className="crm-page">
      <div className="flex items-center justify-between">
        <Link
          to="/marketing/careers"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-blue-600"
        >
          <ArrowLeft weight="bold" size={14} />
          <span>Back to Careers</span>
        </Link>
      </div>

      <form onSubmit={handleSave} className="flex flex-col lg:flex-row gap-5 items-start">
        <section className="flex-1 w-full crm-card p-5 space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="crm-section-title">Job Details</h2>
          </div>

          <div>
            <label className="crm-label" htmlFor="career-title">
              Job Title <span className="text-rose-500">*</span>
            </label>
            <input
              id="career-title"
              type="text"
              required
              value={careerData.title}
              onChange={(e) => setCareerData((prev) => ({ ...prev, title: e.target.value }))}
              placeholder="e.g. Senior AWS DevOps Engineer"
              className="crm-input w-full"
            />
          </div>

          <div>
            <label className="crm-label" htmlFor="career-desc">
              Job Description <span className="text-rose-500">*</span>
            </label>
            <textarea
              id="career-desc"
              rows={7}
              required
              value={careerData.description}
              onChange={(e) => setCareerData((prev) => ({ ...prev, description: e.target.value }))}
              placeholder="Describe responsibilities and team scope..."
              className="crm-textarea"
            />
          </div>

          <div>
            <label className="crm-label" htmlFor="career-req">Requirements</label>
            <textarea
              id="career-req"
              rows={5}
              value={careerData.requirements}
              onChange={(e) => setCareerData((prev) => ({ ...prev, requirements: e.target.value }))}
              placeholder="Skills, experience, and qualifications..."
              className="crm-textarea"
            />
          </div>
        </section>

        <aside className="w-full lg:w-80 shrink-0 crm-card p-5 space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h3 className="crm-section-title">Job Settings</h3>
          </div>

          <div>
            <label className="crm-label" htmlFor="career-type">Job Type</label>
            <select
              id="career-type"
              value={careerData.type}
              onChange={(e) => setCareerData((prev) => ({ ...prev, type: e.target.value }))}
              className="crm-select w-full"
            >
              <option>Full-time</option>
              <option>Part-time</option>
              <option>Contract</option>
              <option>Internship</option>
            </select>
          </div>

          <div>
            <label className="crm-label" htmlFor="career-location">Location</label>
            <input
              id="career-location"
              type="text"
              value={careerData.location}
              onChange={(e) => setCareerData((prev) => ({ ...prev, location: e.target.value }))}
              placeholder="Kathmandu · Hybrid"
              className="crm-input w-full"
            />
          </div>

          <div>
            <label className="crm-label" htmlFor="career-link">Application Link</label>
            <input
              id="career-link"
              type="text"
              value={careerData.application_link}
              onChange={(e) =>
                setCareerData((prev) => ({ ...prev, application_link: e.target.value }))
              }
              placeholder="External URL or mailto: email"
              className="crm-input w-full"
            />
          </div>

          <label className="flex items-center justify-between rounded-lg border border-slate-200 p-2.5 cursor-pointer">
            <span className="text-xs font-medium text-slate-700">Active on Website</span>
            <input
              type="checkbox"
              checked={careerData.is_active}
              onChange={(e) => setCareerData((prev) => ({ ...prev, is_active: e.target.checked }))}
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
            />
          </label>

          <div className="pt-2 border-t border-slate-100">
            <button type="submit" disabled={saving} className="crm-btn-primary w-full">
              <FloppyDisk weight="bold" size={15} />
              <span>{saving ? 'Saving...' : id ? 'Update Opening' : 'Create Opening'}</span>
            </button>
          </div>
        </aside>
      </form>
    </div>
  );
};
