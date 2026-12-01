//! Navigation between the overview and its tool library. Times are monotonic milliseconds.

#[derive(Debug, PartialEq, Eq)]
pub enum WheelAction {
    Scroll,
    Prevent,
    Switch,
}

#[derive(Default)]
struct WheelRun {
    last: f64,
    down: bool,
    distance: f64,
    scrolled: bool,
    consumed: bool,
}

pub struct DeckGestures {
    last_switch: f64,
    wheel: WheelRun,
    touch: Option<(f64, f64, bool)>,
}

impl Default for DeckGestures {
    fn default() -> Self {
        Self {
            last_switch: f64::NEG_INFINITY,
            wheel: WheelRun::default(),
            touch: None,
        }
    }
}

impl DeckGestures {
    pub fn switched(&mut self, now: f64) {
        self.last_switch = now;
    }

    /// Receives unmodified, primarily vertical wheel events. Mode uses DOM_DELTA_* units.
    pub fn wheel(
        &mut self,
        now: f64,
        delta_y: f64,
        mode: u32,
        library: bool,
        can_scroll: bool,
    ) -> WheelAction {
        let down = delta_y > 0.0;
        if now - self.wheel.last > 160.0 || self.wheel.down != down {
            self.wheel = WheelRun {
                down,
                ..Default::default()
            };
        }
        self.wheel.last = now;
        if self.wheel.consumed || now - self.last_switch < 420.0 {
            self.wheel.consumed = true;
            return WheelAction::Prevent;
        }
        if can_scroll {
            self.wheel.scrolled = true;
            return WheelAction::Scroll;
        }
        // A gesture that scrolled content must end before another can turn the page.
        if self.wheel.scrolled || down == library {
            return WheelAction::Scroll;
        }
        let pixels = match mode {
            1 => 16.0,
            2 => 120.0,
            _ => 1.0,
        };
        self.wheel.distance += delta_y.abs() * pixels;
        if self.wheel.distance < 30.0 {
            return WheelAction::Prevent;
        }
        self.wheel.consumed = true;
        WheelAction::Switch
    }

    pub fn start_swipe(&mut self, x: f64, y: f64, library: bool) {
        self.touch = Some((x, y, library));
    }

    pub fn cancel_swipe(&mut self) {
        self.touch = None;
    }

    pub fn end_swipe(&mut self, now: f64, x: f64, y: f64, library: bool) -> bool {
        let Some((start_x, start_y, start_library)) = self.touch.take() else {
            return false;
        };
        let distance = if library { y - start_y } else { start_y - y };
        start_library == library
            && now - self.last_switch >= 420.0
            && distance >= 55.0
            && distance > (start_x - x).abs()
    }
}

#[cfg(test)]
mod tests {
    use super::{DeckGestures, WheelAction::*};

    #[test]
    fn wheel_waits_for_a_fresh_gesture_after_scrolling_or_switching() {
        let mut deck = DeckGestures::default();
        assert_eq!(deck.wheel(0., 90., 0, false, true), Scroll);
        assert_eq!(deck.wheel(160., 90., 0, false, false), Scroll);
        assert_eq!(deck.wheel(321., 29., 0, false, false), Prevent);
        assert_eq!(deck.wheel(330., 1., 0, false, false), Switch);
        deck.switched(330.);
        assert_eq!(deck.wheel(749., -2., 1, true, false), Prevent);
        assert_eq!(deck.wheel(750., -2., 1, true, false), Prevent);
        assert_eq!(deck.wheel(911., -1., 1, true, false), Prevent);
        assert_eq!(deck.wheel(912., -1., 1, true, false), Switch);
        assert_eq!(deck.wheel(1090., 1., 2, false, false), Switch);
    }

    #[test]
    fn swipe_requires_the_same_screen_a_vertical_drag_and_a_settled_transition() {
        let mut deck = DeckGestures::default();
        deck.switched(0.);
        for (now, x, y, in_library, switch) in [
            (419., 0., 55., true, false),
            (420., 0., 55., true, true),
            (421., 55., 55., true, false),
            (422., 0., 54., true, false),
            (423., 0., -55., false, false),
        ] {
            deck.start_swipe(0., 0., true);
            assert_eq!(deck.end_swipe(now, x, y, in_library), switch);
            assert!(!deck.end_swipe(now, x, y, in_library));
        }
        deck.start_swipe(0., 55., false);
        deck.cancel_swipe();
        assert!(!deck.end_swipe(424., 0., 0., false));
    }
}
