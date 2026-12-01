//! JSON-lines protocol for the remote workspace. The host supplies the existing
//! OS-specific JAR, Nginx and log operations and keeps their authorization checks.
use js_sys::{Function, Object, Promise, Reflect};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;

fn get(obj: &JsValue, key: &str) -> JsValue {
    Reflect::get(obj, &key.into()).unwrap_or(JsValue::UNDEFINED)
}
fn set(obj: &Object, key: &str, value: &JsValue) -> Result<(), JsValue> {
    Reflect::set(obj, &key.into(), value).map(|_| ())
}
async fn invoke(host: &JsValue, operation: &str, args: &[JsValue]) -> Result<JsValue, JsValue> {
    let callback = get(host, operation).dyn_into::<Function>()?;
    let values = js_sys::Array::new();
    for arg in args {
        values.push(arg);
    }
    JsFuture::from(Promise::resolve(&callback.apply(host, &values)?)).await
}
async fn dispatch(req: &JsValue, host: &JsValue) -> Result<JsValue, JsValue> {
    let module = get(req, "module");
    let action = get(req, "action");
    let payload = get(req, "payload");
    let access = get(req, "access");
    let session = get(req, "session");
    if module.as_string().as_deref() == Some("logs") {
        let limits = get(&payload, "logAccess");
        if limits.is_falsy() {
            return Err(js_sys::Error::new("日志权限缺失。").into());
        }
        Reflect::set(&payload, &"scope".into(), &"local".into())?;
        let rights = Object::new();
        for key in ["jar", "nginx", "export", "raw"] {
            set(
                &rights,
                key,
                &(get(&limits, key).as_bool() == Some(true)).into(),
            )?;
        }
        return invoke(host, "logs", &[action, payload, rights.into()]).await;
    }
    match action.as_string().as_deref() {
        Some("resolve-legacy-path") => {
            let path = get(&payload, "path");
            if get(&access, "edit").as_bool() != Some(true)
                || !path.as_string().is_some_and(|s| {
                    s.encode_utf16().count() <= 12000 && !s.contains(['\0', '\r', '\n'])
                })
            {
                return Err(js_sys::Error::new("请输入目标主机的绝对文件路径。").into());
            }
            invoke(host, "resolvePath", &[path]).await
        }
        Some("release") => {
            invoke(host, "release", &[session]).await?;
            Ok(true.into())
        }
        _ => {
            if !matches!(module.as_string().as_deref(), Some("jar" | "nginx")) {
                return Err(js_sys::Error::new("未知远程管理栏目。").into());
            }
            invoke(host, "managed", &[module, action, payload, access, session]).await
        }
    }
}

#[wasm_bindgen]
pub async fn answer(request: JsValue, host: JsValue) -> Result<JsValue, JsValue> {
    let response = Object::new();
    set(&response, "id", &get(&request, "id"))?;
    match dispatch(&request, &host).await {
        Ok(result) => set(&response, "result", &result)?,
        Err(error) => set(&response, "error", &get(&error, "message"))?,
    }
    Ok(response.into())
}

use std::{cell::RefCell, collections::BTreeMap, rc::Rc};

/// Owns one authenticated SSH connection. Requests can complete out of order;
/// EOF waits for outstanding replies before the host closes its managers.
#[wasm_bindgen]
pub struct WorkspaceAgent {
    host: JsValue,
    pending: Rc<RefCell<BTreeMap<u64, Promise>>>,
    sequence: u64,
    buffer: String,
    units: usize,
    closing: bool,
}

#[wasm_bindgen]
impl WorkspaceAgent {
    #[wasm_bindgen(constructor)]
    pub fn new(host: JsValue) -> Self {
        Self {
            host,
            pending: Default::default(),
            sequence: 0,
            buffer: String::new(),
            units: 0,
            closing: false,
        }
    }

    /// Node decodes split UTF-8 byte sequences before passing us a chunk.
    pub fn push(&mut self, chunk: &str) -> Result<(), JsValue> {
        if self.closing {
            return Ok(());
        }
        self.units += chunk.encode_utf16().count();
        if self.units > 48_000_000 {
            return Err(js_sys::Error::new("远程管理消息超过大小限制。").into());
        }
        let mut parts = chunk.split_inclusive('\n');
        for part in &mut parts {
            self.buffer.push_str(part);
            if !part.ends_with('\n') {
                continue;
            }
            let line = std::mem::take(&mut self.buffer);
            self.units -= line.encode_utf16().count();
            if line.trim().is_empty() {
                continue;
            }
            let request = js_sys::JSON::parse(&line)?;
            let host = self.host.clone();
            let pending = self.pending.clone();
            let ticket = self.sequence;
            self.sequence += 1;
            let work = wasm_bindgen_futures::future_to_promise(async move {
                let reply = answer(request, host.clone()).await;
                if let Ok(reply) = reply {
                    let _ = invoke(&host, "send", &[reply]).await;
                }
                pending.borrow_mut().remove(&ticket);
                Ok(JsValue::UNDEFINED)
            });
            self.pending.borrow_mut().insert(ticket, work);
        }
        Ok(())
    }

    pub fn close(&mut self) -> Promise {
        self.closing = true;
        let jobs = js_sys::Array::new();
        for job in self.pending.borrow().values() {
            jobs.push(job);
        }
        Promise::all_settled(&jobs)
    }
}
