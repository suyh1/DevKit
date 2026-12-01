use devkit_hash::FileHash;

#[test]
fn empty_file() {
    assert_eq!(
        FileHash::new().finish(),
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
}

#[test]
fn binary_digest_is_independent_of_read_boundaries() {
    let bytes: Vec<u8> = (0..=255).collect();
    for size in [1, 63, 64, 65, bytes.len()] {
        let mut hash = FileHash::new();
        for chunk in bytes.chunks(size) {
            hash.update(chunk);
            hash.update(&[]);
        }
        assert_eq!(
            hash.finish(),
            "40aff2e9d2d8922e47afd4648e6967497158785fbd1da870e7110266bf944880"
        );
    }
}
