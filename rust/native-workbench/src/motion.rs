//! Native Rust motion primitives: damped spring solver, toast queue, and
//! performance/reduced-motion bypass (mirroring src/motion-primitives.ts & src/Motion.tsx).
use crate::icons;
use std::fmt::Write;
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Debug)]
pub struct Spring {
    pub value: f64,
    pub target: f64,
    pub velocity: f64,
    pub stiffness: f64,
    pub damping: f64,
    pub active: bool,
}

impl Spring {
    pub fn new(initial: f64) -> Self {
        Self {
            value: initial,
            target: initial,
            velocity: 0.0,
            stiffness: 420.0,
            damping: 34.0,
            active: false,
        }
    }

    /// Retarget while preserving in-flight velocity (no snap on interruption).
    pub fn set_target(&mut self, target: f64, instant: bool) {
        self.target = target;
        if instant || (self.value - target).abs() < 0.25 {
            self.value = target;
            self.velocity = 0.0;
            self.active = false;
        } else {
            self.active = true;
        }
    }

    /// Advance spring by `dt` seconds (clamped for stability). Returns true while animating.
    pub fn step(&mut self, dt: f64) -> bool {
        if !self.active {
            return false;
        }
        let dt = dt.clamp(0.001, 0.032);
        let force = -self.stiffness * (self.value - self.target);
        let drag = -self.damping * self.velocity;
        let accel = force + drag;
        self.velocity += accel * dt;
        self.value += self.velocity * dt;
        if (self.value - self.target).abs() < 0.25 && self.velocity.abs() < 0.25 {
            self.value = self.target;
            self.velocity = 0.0;
            self.active = false;
        }
        self.active
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
#[allow(dead_code)]
pub enum ToastKind {
    Info,
    Success,
    Error,
}

pub struct Toast {
    pub id: u64,
    pub message: String,
    pub kind: ToastKind,
    pub undo_action: Option<String>,
    pub expires_at: Instant,
}

#[derive(Default)]
pub struct ToastStack {
    next_id: u64,
    items: Vec<Toast>,
}

impl ToastStack {
    pub fn push(&mut self, message: impl Into<String>, kind: ToastKind, undo_action: Option<String>) {
        let msg = message.into();
        if msg.trim().is_empty() {
            return;
        }
        self.next_id += 1;
        let ttl = if undo_action.is_some() { 12 } else { 6 };
        self.items.push(Toast {
            id: self.next_id,
            message: msg,
            kind,
            undo_action,
            expires_at: Instant::now() + Duration::from_secs(ttl),
        });
        if self.items.len() > 3 {
            let overflow = self.items.len() - 3;
            self.items.drain(0..overflow);
        }
    }

    pub fn dismiss(&mut self, id: u64) -> bool {
        let before = self.items.len();
        self.items.retain(|t| t.id != id);
        self.items.len() != before
    }

    pub fn dismiss_undo(&mut self, action: &str) -> bool {
        let before = self.items.len();
        self.items
            .retain(|t| t.undo_action.as_deref() != Some(action));
        self.items.len() != before
    }

    pub fn prune(&mut self, now: Instant) -> bool {
        let before = self.items.len();
        self.items.retain(|t| t.expires_at > now);
        self.items.len() != before
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    pub fn render(&self) -> String {
        if self.items.is_empty() {
            return String::new();
        }
        let mut html = String::from(r#"<div class="notice-stack" aria-live="polite">"#);
        for item in &self.items {
            let icon = match item.kind {
                ToastKind::Success => icons::svg("check", 15),
                ToastKind::Error => icons::svg("alert", 15),
                ToastKind::Info => icons::svg("shield", 15),
            };
            let msg = item
                .message
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;");
            let _ = write!(
                html,
                r#"<div class="app-toast motion-toast" role="status">{icon}<span>{msg}</span>"#
            );
            if let Some(undo) = &item.undo_action {
                let _ = write!(
                    html,
                    r#"<button type="button" data-action="{undo}">{}撤销</button>"#,
                    icons::svg("undo", 13)
                );
            }
            let _ = write!(
                html,
                r#"<button type="button" class="icon-button" data-action="toast-dismiss-{}" aria-label="关闭通知">{}</button></div>"#,
                item.id,
                icons::svg("close", 14)
            );
        }
        html.push_str("</div>");
        html
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spring_converges_and_preserves_velocity_on_retarget() {
        let mut s = Spring::new(0.0);
        s.set_target(100.0, false);
        assert!(s.active);
        for _ in 0..5 {
            s.step(0.016);
        }
        let mid_vel = s.velocity;
        assert!(mid_vel > 0.0);
        s.set_target(200.0, false);
        assert_eq!(s.velocity, mid_vel);
        for _ in 0..120 {
            if !s.step(0.016) {
                break;
            }
        }
        assert!(!s.active);
        assert_eq!(s.value, 200.0);
    }

    #[test]
    fn instant_mode_snaps_immediately_for_reduced_motion_and_performance_mode() {
        let mut s = Spring::new(0.0);
        s.set_target(120.0, true);
        assert!(!s.active);
        assert_eq!(s.value, 120.0);
    }
}
