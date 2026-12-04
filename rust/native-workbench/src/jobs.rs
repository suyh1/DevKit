//! Execute large transforms off the window thread. Keep only the latest queued
//! request per draft slot and never apply a completion to a changed draft.
use super::{Draft, Status, Tool, Workbench};
use blitz_traits::shell::ShellProvider;
use std::{
    collections::VecDeque,
    sync::{Arc, mpsc},
    time::Instant,
};

struct Job {
    slot: usize,
    serial: u64,
    tool: &'static Tool,
    input: Draft,
}

type Outcome = (Result<String, String>, u128);

#[derive(Default)]
pub(crate) struct Jobs {
    serial: u64,
    pending: VecDeque<Job>,
    active: Option<(usize, u64, mpsc::Receiver<Outcome>)>,
}

impl Jobs {
    pub fn schedule(&mut self, state: &mut Workbench, text: &str) -> bool {
        if !state.is_task_page() {
            return false;
        }
        let tool = state.active_tool();
        let slot = state.active;
        let draft = &mut state.drafts[slot];
        if text.len()
            + draft.target.len()
            + draft.regex_replacement.len()
            + draft.regex_pattern.len()
            < 65_536
        {
            return false;
        }
        draft.sync_input(text);
        if matches!(draft.status, Status::Running(_)) {
            return true;
        }
        self.serial += 1;
        let input = Draft {
            input: draft.input.clone(),
            target: draft.target.clone(),
            regex_pattern: draft.regex_pattern.clone(),
            regex_flags: draft.regex_flags.clone(),
            regex_replacement: draft.regex_replacement.clone(),
            bases: draft.bases,
            mode: draft.mode,
            ..Default::default()
        };
        draft.status = Status::Running(self.serial);
        draft.result_ui.reset();
        self.pending.retain(|j| j.slot != slot);
        self.pending.push_back(Job {
            slot,
            serial: self.serial,
            tool,
            input,
        });
        true
    }

    /// Called by the window event loop when a worker wakes it.
    pub fn poll(&mut self, state: &mut Workbench, shell: &Arc<dyn ShellProvider>) -> Option<usize> {
        let mut finished = None;
        if let Some((slot, serial, rx)) = &self.active {
            let (result, elapsed) = match rx.try_recv() {
                Ok(value) => value,
                Err(mpsc::TryRecvError::Empty) => return None,
                Err(mpsc::TryRecvError::Disconnected) => (Err("处理线程已退出。".into()), 0),
            };
            let draft = &mut state.drafts[*slot];
            if matches!(draft.status, Status::Running(n) if n == *serial) {
                draft.finish(result, elapsed);
                finished = Some(*slot);
            }
            self.active = None;
        }
        while let Some(job) = self.pending.pop_front() {
            if !matches!(state.drafts[job.slot].status, Status::Running(n) if n == job.serial) {
                continue;
            }
            let (slot, serial) = (job.slot, job.serial);
            let (tx, rx) = mpsc::channel();
            let window = Arc::clone(shell);
            match std::thread::Builder::new()
                .name("tool-transform".into())
                .spawn(move || {
                    let start = Instant::now();
                    let result = std::panic::catch_unwind(|| job.input.transform(job.tool))
                        .unwrap_or_else(|_| Err("处理未完成。".into()));
                    let _ = tx.send((result, start.elapsed().as_millis()));
                    window.request_redraw();
                }) {
                Ok(_) => self.active = Some((slot, serial, rx)),
                Err(e) => {
                    state.drafts[slot].finish(Err(e.to_string()), 0);
                    finished = Some(slot);
                    shell.request_redraw();
                }
            }
            break;
        }
        finished
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;
    struct Shell;
    impl ShellProvider for Shell {}
    #[test]
    fn a_closed_and_reused_slot_does_not_receive_the_old_output() {
        let shell: Arc<dyn ShellProvider> = Arc::new(Shell);
        let mut jobs = Jobs::default();
        let mut state = Workbench::default();
        state.apply("tool-base64", "");
        let old = "a".repeat(70_000);
        assert!(jobs.schedule(&mut state, &old));
        jobs.poll(&mut state, &shell);
        state.apply("dismiss-base64", &old);
        state.apply("tool-base64", "");
        let next = "b".repeat(70_000);
        assert!(jobs.schedule(&mut state, &next));
        let start = Instant::now();
        while jobs.poll(&mut state, &shell).is_none() {
            assert!(start.elapsed() < Duration::from_secs(10));
            std::thread::sleep(Duration::from_millis(1));
        }
        assert_eq!(
            state.current_result().unwrap().1,
            devkit_text_tools::encode_base64_bytes(next.as_bytes())
        );
    }
}
