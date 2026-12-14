namespace App;

public class Greeter
{
    private readonly CustomerRepo _repo;
    public Greeter(CustomerRepo repo) => _repo = repo;
    public string Greet(int id) => $"Hello, {_repo.Find(id) ?? "guest"}";
}
